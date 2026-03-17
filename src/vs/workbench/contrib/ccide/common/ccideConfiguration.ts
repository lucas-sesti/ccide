/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { localize } from '../../../../nls.js';
import { Extensions, IConfigurationRegistry } from '../../../../platform/configuration/common/configurationRegistry.js';
import { Registry } from '../../../../platform/registry/common/platform.js';

Registry.as<IConfigurationRegistry>(Extensions.Configuration).registerConfiguration({
	id: 'ccide',
	order: 200,
	title: localize('ccideConfigurationTitle', "Ccide"),
	type: 'object',
	properties: {
		'ccide.defaultModel': {
			type: 'string',
			enum: ['sonnet', 'opus', 'haiku'],
			default: 'sonnet',
			description: localize('ccide.defaultModel', "The default Claude model to use for completions and chat."),
		},
		'ccide.autocomplete.enabled': {
			type: 'boolean',
			default: true,
			description: localize('ccide.autocomplete.enabled', "Enable AI-powered inline completions using Claude."),
		},
		'ccide.autocomplete.debounceMs': {
			type: 'number',
			default: 300,
			minimum: 50,
			maximum: 2000,
			description: localize('ccide.autocomplete.debounceMs', "Delay in milliseconds before triggering an autocomplete request after typing."),
		},
		'ccide.anthropicApiKey': {
			type: 'string',
			default: '',
			description: localize('ccide.anthropicApiKey', "Anthropic API key for Claude. Warning: this key is stored as plain text in settings."),
		},
	},
});
