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
		const rootUri = args[0] instanceof URI ? args[0] : undefined;
		if (!rootUri) {
			return;
		}

		const diff = await ipcRenderer.invoke('vscode:ccide-git-diff', rootUri.fsPath) as string;

		if (!diff.trim()) {
			return;
		}

		const claudeService = accessor.get(IClaudeCliService);
		const message = await claudeService.run(
			`Generate a concise commit message following conventional commits format for this diff:\n\n${diff}`,
			CcideModel.Sonnet,
			rootUri.fsPath
		);

		if (!message.trim()) {
			return;
		}

		const scmService = accessor.get(ISCMService);
		for (const repo of scmService.repositories) {
			if (repo.provider.rootUri?.toString() === rootUri.toString()) {
				repo.input.setValue(message.trim(), false);
				break;
			}
		}
	}
});
