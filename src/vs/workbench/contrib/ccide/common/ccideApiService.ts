/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { CancellationToken } from '../../../../base/common/cancellation.js';
import { createDecorator } from '../../../../platform/instantiation/common/instantiation.js';

export const IClaudeApiService = createDecorator<IClaudeApiService>('claudeApiService');

export interface IClaudeApiService {
	readonly _serviceBrand: undefined;
	complete(prefix: string, suffix: string, language: string, token: CancellationToken): Promise<string>;
	hasApiKey(): Promise<boolean>;
}
