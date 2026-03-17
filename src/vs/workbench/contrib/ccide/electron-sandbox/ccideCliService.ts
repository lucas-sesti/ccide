/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { InstantiationType, registerSingleton } from '../../../../platform/instantiation/common/extensions.js';
import { CancellationToken } from '../../../../base/common/cancellation.js';
import { CancellationError } from '../../../../base/common/errors.js';
import { CcideModel, CcideStreamLine } from '../common/ccide.js';
import { IClaudeCliService } from '../common/ccideCliService.js';
import { ipcRenderer } from '../../../../base/parts/sandbox/electron-browser/globals.js';
import { IpcRendererEvent } from '../../../../base/parts/sandbox/electron-browser/electronTypes.js';

class ClaudeCliService implements IClaudeCliService {
	declare readonly _serviceBrand: undefined;

	stream(prompt: string, model: CcideModel, cwd: string): { lines: AsyncIterable<CcideStreamLine>; cancel(): void } {
		let cancelled = false;
		let streamId: string | undefined;
		let cancelFn: (() => void) | undefined;

		const lines = (async function* (): AsyncIterable<CcideStreamLine> {
			const pendingLines: CcideStreamLine[] = [];
			let done = false;
			let errorMsg: string | null = null;
			let notify: (() => void) | undefined;

			const lineHandler = (_event: IpcRendererEvent, ...args: unknown[]) => {
				const [id, lineJson] = args as [string, string];
				if (id !== streamId) { return; }
				try {
					pendingLines.push(JSON.parse(lineJson) as CcideStreamLine);
				} catch { /* skip */ }
				notify?.();
			};

			const endHandler = (_event: IpcRendererEvent, ...args: unknown[]) => {
				const [id, err] = args as [string, string | null];
				if (id !== streamId) { return; }
				errorMsg = err;
				done = true;
				notify?.();
			};

			ipcRenderer.on('vscode:ccide-cli-stream-line', lineHandler);
			ipcRenderer.on('vscode:ccide-cli-stream-end', endHandler);

			try {
				streamId = await ipcRenderer.invoke('vscode:ccide-cli-stream-start', prompt, model as string, cwd) as string;

				cancelFn = () => {
					cancelled = true;
					if (streamId) {
						ipcRenderer.invoke('vscode:ccide-cli-stream-cancel', streamId);
					}
				};

				while (true) {
					while (pendingLines.length > 0) {
						yield pendingLines.shift()!;
					}
					if (done) {
						if (errorMsg && !cancelled) {
							throw new Error(errorMsg);
						}
						return;
					}
					await new Promise<void>(resolve => { notify = resolve; });
				}
			} finally {
				ipcRenderer.removeListener('vscode:ccide-cli-stream-line', lineHandler);
				ipcRenderer.removeListener('vscode:ccide-cli-stream-end', endHandler);
			}
		})();

		return {
			lines,
			cancel: () => {
				if (cancelFn) {
					cancelFn();
				} else {
					cancelled = true;
				}
			},
		};
	}

	async run(prompt: string, model: CcideModel, cwd: string, token?: CancellationToken): Promise<string> {
		return new Promise<string>((resolve, reject) => {
			let settled = false;

			const cancelListener = token?.onCancellationRequested(() => {
				if (settled) { return; }
				settled = true;
				cancelListener?.dispose();
				ipcRenderer.invoke('vscode:ccide-cli-run-cancel', cwd);
				reject(new CancellationError());
			});

			ipcRenderer.invoke('vscode:ccide-cli-run', prompt, model as string, cwd).then(
				result => {
					if (settled) { return; }
					settled = true;
					cancelListener?.dispose();
					resolve(result as string);
				},
				err => {
					if (settled) { return; }
					settled = true;
					cancelListener?.dispose();
					reject(err);
				}
			);
		});
	}
}

registerSingleton(IClaudeCliService, ClaudeCliService, InstantiationType.Delayed);
