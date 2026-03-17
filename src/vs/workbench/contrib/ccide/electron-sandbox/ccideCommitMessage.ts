/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import * as nls from '../../../../nls.js';
import { Action2, MenuId, registerAction2 } from '../../../../platform/actions/common/actions.js';
import { ContextKeyExpr } from '../../../../platform/contextkey/common/contextkey.js';
import { ServicesAccessor } from '../../../../platform/instantiation/common/instantiation.js';
import { Codicon } from '../../../../base/common/codicons.js';
import { URI } from '../../../../base/common/uri.js';
import { ISCMService } from '../../scm/common/scm.js';
import { IClaudeCliService } from '../common/ccideCliService.js';
import { CcideModel } from '../common/ccide.js';
import { ipcRenderer } from '../../../../base/parts/sandbox/electron-browser/globals.js';
import { ILogService } from '../../../../platform/log/common/log.js';
import { IProgressService, ProgressLocation } from '../../../../platform/progress/common/progress.js';
import { CancellationTokenSource } from '../../../../base/common/cancellation.js';
import { isCancellationError } from '../../../../base/common/errors.js';

registerAction2(class CcideGenerateCommitMessage extends Action2 {
	constructor() {
		super({
			id: 'ccide.generateCommitMessage',
			title: nls.localize2('ccide.generateCommitMessage', "Generate Commit Message"),
			icon: Codicon.sparkle,
			f1: false,
			menu: [{
				id: MenuId.SCMInputBox,
				when: ContextKeyExpr.equals('scmProvider', 'git'),
				group: 'navigation',
			}],
		});
	}

	override async run(accessor: ServicesAccessor, ...args: unknown[]): Promise<void> {
		const logService = accessor.get(ILogService);
		const claudeService = accessor.get(IClaudeCliService);
		const progressService = accessor.get(IProgressService);
		const scmService = accessor.get(ISCMService);
		try {
			const rootUri = args[0] instanceof URI ? args[0] : undefined;
			if (!rootUri) {
				logService.warn('[ccide.generateCommitMessage] No rootUri found in args, aborting.');
				return;
			}

			let diff: string;
			try {
				diff = await ipcRenderer.invoke('vscode:ccide-git-diff', rootUri.fsPath) as string;
			} catch (err) {
				logService.error('[ccide.generateCommitMessage] ipcRenderer.invoke failed:', err);
				return;
			}

			if (!diff.trim()) {
				return;
			}

			const cts = new CancellationTokenSource();
			let message: string;
			try {
				message = await progressService.withProgress(
					{
						location: ProgressLocation.Notification,
						title: nls.localize('ccide.generatingCommitMessage', "Generating Commit Message..."),
						cancellable: true,
					},
					async () => {
						logService.info('[ccide.generateCommitMessage] calling claude model:', CcideModel.Haiku);
						const raw = await claudeService.run(
							`Generate a concise commit message following conventional commits format for this diff. Reply with ONLY the commit message, no explanation, no markdown, no code fences:\n\n${diff}`,
							CcideModel.Haiku,
							rootUri.fsPath,
							cts.token
						);
						return raw.replace(/^```[^\n]*\n?|\n?```$/g, '').trim();
					},
					() => cts.cancel()
				);
			} catch (err) {
				if (isCancellationError(err)) {
					return;
				}
				logService.error('[ccide.generateCommitMessage] claudeService.run failed:', err);
				return;
			} finally {
				cts.dispose();
			}

			if (!message.trim()) {
				return;
			}

			for (const repo of scmService.repositories) {
				if (repo.provider.rootUri?.toString() === rootUri.toString()) {
					repo.input.setValue(message.trim(), false);
					break;
				}
			}
		} catch (err) {
			logService.error('[ccide.generateCommitMessage] Unhandled error:', err);
		}
	}
});
