/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { IObservable } from '../../../../base/common/observable.js';
import { URI } from '../../../../base/common/uri.js';
import { RawContextKey } from '../../../../platform/contextkey/common/contextkey.js';
import { IDocumentDiff } from '../../../../editor/common/diff/documentDiffProvider.js';
import { ITextModel } from '../../../../editor/common/model.js';
import { createDecorator } from '../../../../platform/instantiation/common/instantiation.js';

export const CCIDE_CONTEXT_HAS_ENTRY = new RawContextKey<boolean>('ccide.hasEntry', false);

export const enum CcideModel {
	Sonnet = 'claude-sonnet-4-6',
	Opus = 'claude-opus-4-6',
	Haiku = 'claude-haiku-4-5-20251001',
}

export function resolveCcideModel(configValue: string | undefined): CcideModel {
	switch (configValue) {
		case 'opus': return CcideModel.Opus;
		case 'haiku': return CcideModel.Haiku;
		case 'sonnet':
		default: return CcideModel.Sonnet;
	}
}

export type CcideToolResultBlock = {
	type: 'tool_result';
	tool_use_id: string;
	content: string;
};

export type CcideStreamLine =
	| { type: 'assistant'; message: { content: Array<{ type: 'text'; text: string } | { type: 'tool_use'; id: string; name: string; input: unknown }> } }
	| { type: 'user'; message: { content: Array<CcideToolResultBlock> }; tool_use_result?: Record<string, unknown> }
	| { type: 'system'; subtype: string; [key: string]: unknown }
	| { type: 'result'; subtype: 'success' | 'error'; result?: string; error?: string };

export interface ICcideModifiedEntry {
	readonly originalURI: URI;
	readonly modifiedModel: ITextModel;
	readonly diffInfo: IObservable<IDocumentDiff | null>;
	readonly state: IObservable<'modified' | 'accepted' | 'rejected'>;
	readonly originalContent: string;
	accept(): void;
	reject(): void;
	restoreModified(): void;
}

export interface ICcideDiffIntegration {
	readonly _serviceBrand: undefined;
	registerEntry(entry: ICcideModifiedEntry): void;
}

export const ICcideDiffIntegration = createDecorator<ICcideDiffIntegration>('ccideDiffIntegration');
