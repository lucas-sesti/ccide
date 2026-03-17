/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { CancellationToken } from '../../../../base/common/cancellation.js';
import { localize } from '../../../../nls.js';
import { IConfigurationService } from '../../../../platform/configuration/common/configuration.js';
import { InstantiationType, registerSingleton } from '../../../../platform/instantiation/common/extensions.js';
import { ipcRenderer, process } from '../../../../base/parts/sandbox/electron-browser/globals.js';
import { IClaudeApiService } from '../common/ccideApiService.js';

class ClaudeApiService implements IClaudeApiService {
	declare readonly _serviceBrand: undefined;

	private _cachedApiKey: string | null | undefined = undefined;

	constructor(
		@IConfigurationService private readonly _configurationService: IConfigurationService,
	) { }

	async complete(prefix: string, suffix: string, language: string, token: CancellationToken): Promise<string> {
		if (token.isCancellationRequested) {
			return '';
		}

		const apiKey = await this._resolveApiKey();
		if (!apiKey) {
			throw new Error(localize('ccide.noApiKey', "No Anthropic API key found. Set ANTHROPIC_API_KEY environment variable or configure it in settings."));
		}

		const controller = new AbortController();
		const disposable = token.onCancellationRequested(() => controller.abort());

		try {
			const response = await fetch('https://api.anthropic.com/v1/messages', {
				method: 'POST',
				headers: {
					'content-type': 'application/json',
					'x-api-key': apiKey,
					'anthropic-version': '2023-06-01',
				},
				body: JSON.stringify({
					model: 'claude-haiku-4-5-20251001',
					max_tokens: 256,
					messages: [
						{
							role: 'user',
							content: `Complete the following code. Output ONLY the completion text, nothing else.\n\n<prefix>\n${prefix}\n</prefix>\n<suffix>\n${suffix}\n</suffix>\n\nLanguage: ${language}`,
						},
					],
				}),
				signal: controller.signal,
			});

			if (response.status === 401) {
				this._cachedApiKey = undefined;
				const retryKey = await this._resolveApiKey();
				if (retryKey) {
					return this._doRequest(retryKey, prefix, suffix, language, controller.signal);
				}
				throw new Error(localize('ccide.invalidApiKey', "Invalid Anthropic API key. Please check your configuration."));
			}

			if (!response.ok) {
				throw new Error(localize('ccide.apiError', "Anthropic API error: {0}", `${response.status} ${response.statusText}`));
			}

			const data = await response.json() as { content: Array<{ type: string; text: string }> };
			const textBlock = data.content.find(b => b.type === 'text');
			return textBlock?.text ?? '';
		} finally {
			disposable.dispose();
		}
	}

	private async _doRequest(apiKey: string, prefix: string, suffix: string, language: string, signal: AbortSignal): Promise<string> {
		const response = await fetch('https://api.anthropic.com/v1/messages', {
			method: 'POST',
			headers: {
				'content-type': 'application/json',
				'x-api-key': apiKey,
				'anthropic-version': '2023-06-01',
			},
			body: JSON.stringify({
				model: 'claude-haiku-4-5-20251001',
				max_tokens: 256,
				messages: [
					{
						role: 'user',
						content: `Complete the following code. Output ONLY the completion text, nothing else.\n\n<prefix>\n${prefix}\n</prefix>\n<suffix>\n${suffix}\n</suffix>\n\nLanguage: ${language}`,
					},
				],
			}),
			signal,
		});

		if (!response.ok) {
			throw new Error(localize('ccide.apiError', "Anthropic API error: {0}", `${response.status} ${response.statusText}`));
		}

		const data = await response.json() as { content: Array<{ type: string; text: string }> };
		const textBlock = data.content.find(b => b.type === 'text');
		return textBlock?.text ?? '';
	}

	async hasApiKey(): Promise<boolean> {
		const key = await this._resolveApiKey();
		return key !== null;
	}

	private async _resolveApiKey(): Promise<string | null> {
		if (this._cachedApiKey !== undefined) {
			return this._cachedApiKey;
		}

		const envKey = process.env['ANTHROPIC_API_KEY'];
		if (envKey) {
			this._cachedApiKey = envKey;
			return envKey;
		}

		if (process.platform === 'darwin') {
			try {
				const username = await ipcRenderer.invoke('vscode:ccide-keychain-username') as string;
				const keychainKey = await ipcRenderer.invoke('vscode:ccide-keychain-get', 'Claude Code-credentials', username) as string | null;
				if (keychainKey) {
					this._cachedApiKey = keychainKey;
					return keychainKey;
				}
			} catch {
			}
		}

		const settingsKey = this._configurationService.getValue<string>('ccide.anthropicApiKey');
		if (settingsKey) {
			this._cachedApiKey = settingsKey;
			return settingsKey;
		}

		this._cachedApiKey = null;
		return null;
	}
}

registerSingleton(IClaudeApiService, ClaudeApiService, InstantiationType.Delayed);
