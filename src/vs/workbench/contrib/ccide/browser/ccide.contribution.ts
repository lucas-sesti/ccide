/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

// Configuration
import '../common/ccideConfiguration.js';

// Chat agent (registers CCIDE as a native Chat participant)
import './chat/ccideChatAgent.js';

// Inline completions
import { EditorContributionInstantiation } from '../../../../editor/browser/editorExtensions.js';
import { registerEditorContribution } from '../../../../editor/browser/editorExtensions.js';
import { CcideInlineCompletions } from './completions/ccideInlineCompletions.js';

registerEditorContribution(CcideInlineCompletions.ID, CcideInlineCompletions, EditorContributionInstantiation.Lazy);

// Diff integration
import { registerSingleton, InstantiationType } from '../../../../platform/instantiation/common/extensions.js';
import { ICcideDiffIntegration } from '../common/ccide.js';
import { CcideDiffEditorIntegration } from './diff/ccideDiffIntegration.js';

registerSingleton(ICcideDiffIntegration, CcideDiffEditorIntegration, InstantiationType.Delayed);

// Set API Key command
import { localize2 } from '../../../../nls.js';
import { Action2, registerAction2 } from '../../../../platform/actions/common/actions.js';
import { ServicesAccessor } from '../../../../platform/instantiation/common/instantiation.js';
import { IQuickInputService } from '../../../../platform/quickinput/common/quickInput.js';
import { IConfigurationService } from '../../../../platform/configuration/common/configuration.js';

registerAction2(class CcideSetApiKey extends Action2 {
	constructor() {
		super({
			id: 'ccide.setApiKey',
			title: localize2('ccide.setApiKey', "Ccide: Set Anthropic API Key"),
			f1: true,
		});
	}

	override async run(accessor: ServicesAccessor): Promise<void> {
		const quickInput = accessor.get(IQuickInputService);
		const configService = accessor.get(IConfigurationService);

		const current = configService.getValue<string>('ccide.anthropicApiKey') || '';
		const value = await quickInput.input({
			title: localize2('ccide.setApiKey.prompt', "Enter Anthropic API Key").value,
			value: current,
			password: true,
		});

		if (value !== undefined) {
			await configService.updateValue('ccide.anthropicApiKey', value);
		}
	}
});
