/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { createDecorator } from '../../../../platform/instantiation/common/instantiation.js';
import { CancellationToken } from '../../../../base/common/cancellation.js';
import { CcideModel, CcideStreamLine } from './ccide.js';

export const IClaudeCliService = createDecorator<IClaudeCliService>('claudeCliService');

export interface IClaudeCliService {
	readonly _serviceBrand: undefined;
	stream(prompt: string, model: CcideModel, cwd: string): { lines: AsyncIterable<CcideStreamLine>; cancel(): void };
	run(prompt: string, model: CcideModel, cwd: string, token?: CancellationToken): Promise<string>;
}
