/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import {
	CancellationToken,
	CancellationTokenSource,
} from "../../../../../base/common/cancellation.js";
import { Emitter } from "../../../../../base/common/event.js";
import { MarkdownString } from "../../../../../base/common/htmlContent.js";
import {
	Disposable,
	toDisposable,
} from "../../../../../base/common/lifecycle.js";
import { URI } from "../../../../../base/common/uri.js";
import { VSBuffer } from "../../../../../base/common/buffer.js";
import { IConfigurationService } from "../../../../../platform/configuration/common/configuration.js";
import { ExtensionIdentifier } from "../../../../../platform/extensions/common/extensions.js";
import { IFileService } from "../../../../../platform/files/common/files.js";
import { IWorkspaceContextService } from "../../../../../platform/workspace/common/workspace.js";
import { ITextFileService } from "../../../../services/textfile/common/textfiles.js";
import { IEditorService } from "../../../../services/editor/common/editorService.js";
import { nullExtensionDescription } from "../../../../services/extensions/common/extensions.js";
import {
	IWorkbenchContribution,
	registerWorkbenchContribution2,
	WorkbenchPhase,
} from "../../../../common/contributions.js";
import {
	ChatAgentLocation,
	ChatModeKind,
} from "../../../chat/common/constants.js";
import {
	IChatAgentImplementation,
	IChatAgentRequest,
	IChatAgentResult,
	IChatAgentService,
} from "../../../chat/common/participants/chatAgents.js";
import { IChatProgress } from "../../../chat/common/chatService/chatService.js";
import {
	ILanguageModelChatInfoOptions,
	ILanguageModelChatMetadataAndIdentifier,
	ILanguageModelChatProvider,
	ILanguageModelsService,
} from "../../../chat/common/languageModels.js";
import { ILogService } from "../../../../../platform/log/common/log.js";
import { IClaudeCliService } from "../../common/ccideCliService.js";
import {
	CcideModel,
	CcideStreamLine,
	ICcideDiffIntegration,
	resolveCcideModel,
} from "../../common/ccide.js";
import { CcideModifiedEntry } from "../diff/ccideDiffIntegration.js";
import { IInstantiationService } from "../../../../../platform/instantiation/common/instantiation.js";
import { isCodeEditor } from "../../../../../editor/browser/editorBrowser.js";
import {
	isChatRequestFileEntry,
	isImplicitVariableEntry,
	isStringVariableEntry,
} from "../../../chat/common/attachments/chatVariableEntries.js";

const CCIDE_AGENT_ID = "ccide.claude";

class CcideLanguageModelProvider
	extends Disposable
	implements ILanguageModelChatProvider
{
	private readonly _onDidChange = this._register(new Emitter<void>());
	readonly onDidChange = this._onDidChange.event;

	async provideLanguageModelChatInfo(
		_options: ILanguageModelChatInfoOptions,
		_token: CancellationToken,
	): Promise<ILanguageModelChatMetadataAndIdentifier[]> {
		return [
			this._makeModel("Claude Sonnet 4.6", CcideModel.Sonnet, true),
			this._makeModel("Claude Opus 4.6", CcideModel.Opus, false),
			this._makeModel("Claude Haiku 4.5", CcideModel.Haiku, false),
		];
	}

	private _makeModel(
		name: string,
		id: CcideModel,
		isDefault: boolean,
	): ILanguageModelChatMetadataAndIdentifier {
		return {
			identifier: `ccide:${id}`,
			metadata: {
				extension: new ExtensionIdentifier("vscode.ccide"),
				name,
				id,
				vendor: "ccide",
				version: "1.0",
				family: id,
				maxInputTokens: 200000,
				maxOutputTokens: 8192,
				isDefaultForLocation: isDefault
					? { [ChatAgentLocation.Chat]: true }
					: {},
				isUserSelectable: true,
				modelPickerCategory: undefined,
				capabilities: { toolCalling: true, agentMode: true },
			},
		};
	}

	async sendChatRequest(): Promise<never> {
		throw new Error(
			"CCIDE models do not support direct chat requests via language model service",
		);
	}

	async provideTokenCount(): Promise<number> {
		return 0;
	}

	notifyChange(): void {
		this._onDidChange.fire();
	}
}

export class CcideChatAgent
	extends Disposable
	implements IWorkbenchContribution
{
	static readonly ID = "workbench.contrib.ccideChatAgent";

	constructor(
		@IChatAgentService private readonly _chatAgentService: IChatAgentService,
		@IClaudeCliService private readonly _claudeCliService: IClaudeCliService,
		@IConfigurationService
		private readonly _configurationService: IConfigurationService,
		@IWorkspaceContextService
		private readonly _workspaceContextService: IWorkspaceContextService,
		@IFileService private readonly _fileService: IFileService,
		@ITextFileService private readonly _textFileService: ITextFileService,
		@IEditorService private readonly _editorService: IEditorService,
		@ICcideDiffIntegration
		private readonly _diffIntegration: ICcideDiffIntegration,
		@IInstantiationService
		private readonly _instantiationService: IInstantiationService,
		@ILanguageModelsService
		private readonly _languageModelsService: ILanguageModelsService,
		@ILogService private readonly _logService: ILogService,
	) {
		super();

		const impl: IChatAgentImplementation = {
			invoke: (request, progress, _history, token): Promise<IChatAgentResult> =>
				this._invoke(request, progress, token),
		};

		// isCore: false so that _preferExtensionAgent() picks this agent over the
		// core SetupAgent (which shows "Sign in to use AI Features").
		const agentData = {
			id: CCIDE_AGENT_ID,
			name: "Claude",
			fullName: "Claude",
			isDefault: true,
			isCore: false,
			locations: [ChatAgentLocation.Chat],
			modes: [ChatModeKind.Ask, ChatModeKind.Edit, ChatModeKind.Agent],
			slashCommands: [],
			disambiguation: [],
			metadata: {},
			extensionId: nullExtensionDescription.identifier,
			extensionVersion: undefined,
			extensionDisplayName: nullExtensionDescription.name,
			extensionPublisherId: nullExtensionDescription.publisher,
		};

		this._logService.info("[CCIDE] Registering Claude chat agent");
		this._register(
			this._chatAgentService.registerAgent(CCIDE_AGENT_ID, agentData),
		);
		this._register(
			this._chatAgentService.registerAgentImplementation(CCIDE_AGENT_ID, impl),
		);

		const vendorDescriptor = {
			vendor: "ccide",
			displayName: "Claude",
			configuration: undefined,
			managementCommand: undefined,
			when: undefined,
		};
		this._languageModelsService.deltaLanguageModelChatProviderDescriptors(
			[vendorDescriptor],
			[],
		);
		this._register(
			toDisposable(() =>
				this._languageModelsService.deltaLanguageModelChatProviderDescriptors(
					[],
					[vendorDescriptor],
				),
			),
		);

		const modelProvider = this._register(new CcideLanguageModelProvider());
		this._register(
			this._languageModelsService.registerLanguageModelProvider(
				"ccide",
				modelProvider,
			),
		);
		modelProvider.notifyChange();

		this._register(
			this._chatAgentService.onDidChangeAgents(() => {
				const defaultAgent = this._chatAgentService.getDefaultAgent(
					ChatAgentLocation.Chat,
				);
				this._logService.info(
					`[CCIDE] Default agent for Chat: ${defaultAgent?.id ?? "(none)"} isCore=${defaultAgent?.isCore}`,
				);
			}),
		);
	}

	private _resolveModel(userSelectedModelId: string | undefined): CcideModel {
		if (userSelectedModelId) {
			const modelId = userSelectedModelId.replace(/^ccide:/, "") as CcideModel;
			if (
				modelId === CcideModel.Sonnet ||
				modelId === CcideModel.Opus ||
				modelId === CcideModel.Haiku
			) {
				return modelId;
			}
		}
		return resolveCcideModel(
			this._configurationService.getValue<string>("ccide.defaultModel"),
		);
	}

	private _buildPrompt(request: IChatAgentRequest): string {
		const parts: string[] = [];

		// Active editor context (file + optional selection)
		const editorControl = this._editorService.activeTextEditorControl;
		if (isCodeEditor(editorControl)) {
			const editorModel = editorControl.getModel();
			if (editorModel) {
				const filePath = editorModel.uri.fsPath;
				const selection = editorControl.getSelection();
				if (selection && !selection.isEmpty()) {
					const selectedText = editorModel.getValueInRange(selection);
					parts.push(
						`<file path="${filePath}" lines="${selection.startLineNumber}-${selection.endLineNumber}">\n${selectedText}\n</file>`,
					);
				} else {
					parts.push(
						`<file path="${filePath}">\n${editorModel.getValue()}\n</file>`,
					);
				}
			}
		}

		// Explicitly attached files via #file or implicit context
		for (const variable of request.variables.variables) {
			if (isStringVariableEntry(variable) && variable.uri && variable.value) {
				parts.push(
					`<file path="${variable.uri.fsPath}">\n${variable.value}\n</file>`,
				);
			} else if (
				isChatRequestFileEntry(variable) &&
				typeof variable.value === "string"
			) {
				const uri = (variable as { uri?: URI }).uri;
				if (uri) {
					parts.push(`<file path="${uri.fsPath}">\n${variable.value}\n</file>`);
				}
			} else if (isImplicitVariableEntry(variable) && variable.uri) {
				// implicit context (e.g. active file auto-attached by the chat widget)
				// value may be a URI; content reading is skipped to avoid duplication with active editor
			}
		}

		if (parts.length > 0) {
			return `${parts.join("\n")}\n\n${request.message}`;
		}
		return request.message;
	}

	private async _invoke(
		request: IChatAgentRequest,
		progress: (parts: IChatProgress[]) => void,
		token: CancellationToken,
	): Promise<IChatAgentResult> {
		this._logService.info(
			`[CCIDE] invoke called, message="${request.message.slice(0, 80)}"`,
		);
		const folders = this._workspaceContextService.getWorkspace().folders;
		const cwd = folders.length > 0 ? folders[0].uri.fsPath : "/";
		const model = this._resolveModel(request.userSelectedModelId);

		const prompt = this._buildPrompt(request);
		const { lines, cancel } = this._claudeCliService.stream(prompt, model, cwd);
		const cts = new CancellationTokenSource(token);
		const cancelDisposable = token.onCancellationRequested(() => {
			cancel();
		});

		const pendingEdits = new Map<
			string,
			{ uri: URI; originalContent: string }
		>();

		try {
			for await (const line of lines) {
				if (cts.token.isCancellationRequested) {
					break;
				}
				await this._processLine(line, progress, pendingEdits, cwd);
			}
		} catch (err) {
			cancelDisposable.dispose();
			cts.dispose();
			return {
				errorDetails: {
					message: String(err),
					responseIsFiltered: false,
				},
			};
		}

		cancelDisposable.dispose();
		cts.dispose();
		return {};
	}

	private async _processLine(
		line: CcideStreamLine,
		progress: (parts: IChatProgress[]) => void,
		pendingEdits: Map<string, { uri: URI; originalContent: string }>,
		cwd: string,
	): Promise<void> {
		switch (line.type) {
			case "assistant": {
				for (const block of line.message.content) {
					if (block.type === "text" && block.text) {
						progress([
							{
								kind: "markdownContent",
								content: new MarkdownString(block.text),
							},
						]);
					} else if (block.type === "tool_use") {
						await this._onToolUse(
							block.id,
							block.name,
							block.input as Record<string, unknown>,
							pendingEdits,
							cwd,
						);
					}
				}
				break;
			}
			case "user": {
				for (const block of line.message.content) {
					if (block.type === "tool_result") {
						await this._onToolResult(
							block.tool_use_id,
							pendingEdits,
							line.tool_use_result,
							progress,
						);
					}
				}
				break;
			}
			case "result": {
				if (line.subtype === "error" && line.error) {
					progress([
						{
							kind: "markdownContent",
							content: new MarkdownString(`\n\n**Error:** ${line.error}`),
						},
					]);
				}
				break;
			}
		}
	}

	private async _onToolUse(
		id: string,
		name: string,
		input: Record<string, unknown>,
		pendingEdits: Map<string, { uri: URI; originalContent: string }>,
		cwd: string,
	): Promise<void> {
		const nameLower = name.toLowerCase();
		if (!nameLower.includes("write") && !nameLower.includes("edit")) {
			return;
		}

		const filePath = (input["file_path"] ?? input["path"]) as
			| string
			| undefined;
		if (!filePath) {
			return;
		}

		const uri = filePath.startsWith("/")
			? URI.file(filePath)
			: URI.file(`${cwd}/${filePath}`);

		try {
			const content = await this._fileService.readFile(uri);
			pendingEdits.set(id, { uri, originalContent: content.value.toString() });
		} catch {
			pendingEdits.set(id, { uri, originalContent: "" });
		}
	}

	private async _onToolResult(
		toolUseId: string,
		pendingEdits: Map<string, { uri: URI; originalContent: string }>,
		toolUseResult: Record<string, unknown> | undefined,
		progress: (parts: IChatProgress[]) => void,
	): Promise<void> {
		const pending = pendingEdits.get(toolUseId);
		if (!pending) {
			return;
		}
		pendingEdits.delete(toolUseId);

		const { uri, originalContent } = pending;

		try {
			const modifiedFileContent = await this._fileService.readFile(uri);
			const modifiedContent = modifiedFileContent.value.toString();

			const originalFromResult =
				(toolUseResult?.["originalFile"] as string | null | undefined) ??
				originalContent;

			await this._fileService.writeFile(
				uri,
				VSBuffer.fromString(originalFromResult),
			);
			await this._textFileService.revert(uri);

			const entry = this._instantiationService.createInstance(
				CcideModifiedEntry,
				uri,
				modifiedContent,
			);
			this._diffIntegration.registerEntry(entry);

			await this._editorService.openEditor({ resource: uri });

			const fileName = uri.path.split("/").pop() ?? uri.fsPath;
			progress([
				{
					kind: "markdownContent",
					content: new MarkdownString(
						`\n\n*Proposed changes to \`${fileName}\` — accept or reject in the editor.*`,
					),
				},
			]);
		} catch (err) {
			progress([
				{
					kind: "markdownContent",
					content: new MarkdownString(
						`\n\n**Failed to register diff for ${uri.fsPath}:** ${err}`,
					),
				},
			]);
		}
	}
}

registerWorkbenchContribution2(
	CcideChatAgent.ID,
	CcideChatAgent,
	WorkbenchPhase.BlockRestore,
);
