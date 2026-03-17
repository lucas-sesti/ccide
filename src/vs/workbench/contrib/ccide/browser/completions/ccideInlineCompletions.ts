/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { CancellationToken } from '../../../../../base/common/cancellation.js';
import { Disposable } from '../../../../../base/common/lifecycle.js';
import { ICodeEditor } from '../../../../../editor/browser/editorBrowser.js';
import { Position } from '../../../../../editor/common/core/position.js';
import { Range } from '../../../../../editor/common/core/range.js';
import { InlineCompletionContext, InlineCompletions, InlineCompletionsProvider, InlineCompletionsDisposeReason } from '../../../../../editor/common/languages.js';
import { ITextModel } from '../../../../../editor/common/model.js';
import { ILanguageFeaturesService } from '../../../../../editor/common/services/languageFeatures.js';
import { localize } from '../../../../../nls.js';
import { IConfigurationService } from '../../../../../platform/configuration/common/configuration.js';
import { IEditorContribution } from '../../../../../editor/common/editorCommon.js';
import { IStatusbarService, StatusbarAlignment } from '../../../../services/statusbar/browser/statusbar.js';
import { IClaudeApiService } from '../../common/ccideApiService.js';

interface CachedCompletion {
	result: string;
	version: number;
}

export class CcideInlineCompletions extends Disposable implements IEditorContribution, InlineCompletionsProvider {

	static readonly ID = 'editor.contrib.ccideInlineCompletions';

	readonly groupId = 'ccide-inline';
	readonly yieldsToGroupIds = ['copilot'];

	private readonly _cache = new Map<string, CachedCompletion>();
	private _apiKeyWarningShown = false;

	constructor(
		_editor: ICodeEditor,
		@IClaudeApiService private readonly _apiService: IClaudeApiService,
		@IConfigurationService private readonly _configurationService: IConfigurationService,
		@IStatusbarService private readonly _statusbarService: IStatusbarService,
		@ILanguageFeaturesService private readonly _languageFeaturesService: ILanguageFeaturesService,
	) {
		super();

		this._register(this._languageFeaturesService.inlineCompletionsProvider.register('*', this));
	}

	async provideInlineCompletions(model: ITextModel, position: Position, _context: InlineCompletionContext, token: CancellationToken): Promise<InlineCompletions | null> {
		if (!this._configurationService.getValue<boolean>('ccide.autocomplete.enabled')) {
			return null;
		}

		const hasKey = await this._apiService.hasApiKey();
		if (!hasKey) {
			if (!this._apiKeyWarningShown) {
				this._apiKeyWarningShown = true;
				this._statusbarService.addEntry(
					{
						name: localize('ccide.statusbar.name', "Ccide"),
						text: '$(warning) Ccide: No API Key',
						ariaLabel: localize('ccide.noApiKeyWarning', "Ccide: No Anthropic API key configured"),
					},
					'ccide.noApiKey',
					StatusbarAlignment.RIGHT,
					-1
				);
			}
			return null;
		}

		const prefix = model.getValueInRange(new Range(
			Math.max(1, position.lineNumber - 100),
			1,
			position.lineNumber,
			position.column,
		));
		const endLine = Math.min(model.getLineCount(), position.lineNumber + 30);
		const suffix = model.getValueInRange(new Range(
			position.lineNumber,
			position.column,
			endLine,
			model.getLineMaxColumn(endLine),
		));

		const cacheKey = `${model.uri.toString()}:${position.lineNumber}:${prefix.slice(-50)}`;
		const cached = this._cache.get(cacheKey);
		if (cached && cached.version === model.getVersionId()) {
			return {
				items: [{
					insertText: cached.result,
					range: new Range(position.lineNumber, position.column, position.lineNumber, position.column),
				}],
			};
		}

		if (token.isCancellationRequested) {
			return null;
		}

		const result = await this._apiService.complete(prefix, suffix, model.getLanguageId(), token);
		if (!result || token.isCancellationRequested) {
			return null;
		}

		this._cache.set(cacheKey, { result, version: model.getVersionId() });

		return {
			items: [{
				insertText: result,
				range: new Range(position.lineNumber, position.column, position.lineNumber, position.column),
			}],
		};
	}

	disposeInlineCompletions(_completions: InlineCompletions, _reason: InlineCompletionsDisposeReason): void {
	}
}
