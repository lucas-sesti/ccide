/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import * as dom from '../../../../../base/browser/dom.js';
import { VSBuffer } from '../../../../../base/common/buffer.js';
import { localize, localize2 } from '../../../../../nls.js';
import { ViewPane, IViewPaneOptions } from '../../../../browser/parts/views/viewPane.js';
import { IKeybindingService } from '../../../../../platform/keybinding/common/keybinding.js';
import { IContextMenuService } from '../../../../../platform/contextview/browser/contextView.js';
import { IConfigurationService } from '../../../../../platform/configuration/common/configuration.js';
import { IContextKeyService } from '../../../../../platform/contextkey/common/contextkey.js';
import { IViewDescriptorService, IViewContainersRegistry, IViewsRegistry, ViewContainerLocation, Extensions as ViewExtensions } from '../../../../common/views.js';
import { IInstantiationService } from '../../../../../platform/instantiation/common/instantiation.js';
import { IOpenerService } from '../../../../../platform/opener/common/opener.js';
import { IThemeService } from '../../../../../platform/theme/common/themeService.js';
import { IHoverService } from '../../../../../platform/hover/browser/hover.js';
import { IStorageService, StorageScope, StorageTarget } from '../../../../../platform/storage/common/storage.js';
import { IWorkspaceContextService } from '../../../../../platform/workspace/common/workspace.js';
import { IFileService } from '../../../../../platform/files/common/files.js';
import { ITextFileService } from '../../../../services/textfile/common/textfiles.js';
import { URI } from '../../../../../base/common/uri.js';
import { IClaudeCliService } from '../../common/ccideCliService.js';
import { CCIDE_CHAT_VIEW_ID, CCIDE_VIEW_CONTAINER_ID, CcideModel, CcideStreamLine, ICcideDiffIntegration } from '../../common/ccide.js';
import { CcideModifiedEntry } from '../diff/ccideDiffIntegration.js';
import { IMarkdownRendererService } from '../../../../../platform/markdown/browser/markdownRenderer.js';
import { CcideChatWidget } from './ccideChatWidget.js';
import { Registry } from '../../../../../platform/registry/common/platform.js';
import { SyncDescriptor } from '../../../../../platform/instantiation/common/descriptors.js';
import { ViewPaneContainer } from '../../../../browser/parts/views/viewPaneContainer.js';
import { Codicon } from '../../../../../base/common/codicons.js';
import { registerIcon } from '../../../../../platform/theme/common/iconRegistry.js';

import '../media/ccide.css';

const SELECTED_MODEL_KEY = 'ccide.selectedModel';

const MODEL_OPTIONS: { label: string; value: CcideModel }[] = [
	{ label: 'Sonnet', value: CcideModel.Sonnet },
	{ label: 'Opus', value: CcideModel.Opus },
	{ label: 'Haiku', value: CcideModel.Haiku },
];

type LogLevel = 'INFO' | 'WARN' | 'ERROR';

export class CcideChatViewPane extends ViewPane {

	private _widget!: CcideChatWidget;
	private _inputArea!: HTMLTextAreaElement;
	private _modelSelect!: HTMLSelectElement;
	private _sendButton!: HTMLButtonElement;
	private _cancelButton!: HTMLButtonElement;
	private _cancelFn: (() => void) | undefined;
	private _isStreaming = false;
	private _debugPanel!: HTMLElement;
	private _debugEntries!: HTMLElement;
	private _debugVisible = false;
	private readonly _pendingEdits = new Map<string, { uri: URI; originalContent: string }>();

	constructor(
		options: IViewPaneOptions,
		@IClaudeCliService private readonly _claudeCliService: IClaudeCliService,
		@IStorageService private readonly _storageService: IStorageService,
		@IWorkspaceContextService private readonly _workspaceContextService: IWorkspaceContextService,
		@IMarkdownRendererService private readonly _markdownRendererService: IMarkdownRendererService,
		@IFileService private readonly _fileService: IFileService,
		@ITextFileService private readonly _textFileService: ITextFileService,
		@ICcideDiffIntegration private readonly _diffIntegration: ICcideDiffIntegration,
		@IKeybindingService keybindingService: IKeybindingService,
		@IContextMenuService contextMenuService: IContextMenuService,
		@IConfigurationService configurationService: IConfigurationService,
		@IContextKeyService contextKeyService: IContextKeyService,
		@IViewDescriptorService viewDescriptorService: IViewDescriptorService,
		@IInstantiationService instantiationService: IInstantiationService,
		@IOpenerService openerService: IOpenerService,
		@IThemeService themeService: IThemeService,
		@IHoverService hoverService: IHoverService,
	) {
		super(options, keybindingService, contextMenuService, configurationService, contextKeyService, viewDescriptorService, instantiationService, openerService, themeService, hoverService);
	}

	protected override renderBody(container: HTMLElement): void {
		super.renderBody(container);
		container.classList.add('ccide-chat-view');

		this._widget = this._register(new CcideChatWidget(container, this._markdownRendererService));

		this._debugPanel = dom.append(container, dom.$('.ccide-debug-panel'));
		const debugHeader = dom.append(this._debugPanel, dom.$('.ccide-debug-header'));
		const debugTitle = dom.append(debugHeader, dom.$('span'));
		debugTitle.textContent = 'Debug Logs';
		const clearBtn = dom.append(debugHeader, dom.$<HTMLButtonElement>('button.ccide-debug-clear'));
		clearBtn.textContent = 'Clear';
		this._register(dom.addDisposableListener(clearBtn, 'click', () => {
			dom.clearNode(this._debugEntries);
		}));
		this._debugEntries = dom.append(this._debugPanel, dom.$('.ccide-debug-entries'));
		this._debugPanel.style.display = 'none';

		const inputArea = dom.append(container, dom.$('.input-area'));
		const inputRow = dom.append(inputArea, dom.$('.input-row'));

		this._modelSelect = dom.append(inputRow, dom.$<HTMLSelectElement>('select'));
		const savedModel = this._storageService.get(SELECTED_MODEL_KEY, StorageScope.PROFILE);
		for (const opt of MODEL_OPTIONS) {
			const option = dom.append(this._modelSelect, dom.$<HTMLOptionElement>('option'));
			option.value = opt.value;
			option.textContent = opt.label;
			if (opt.value === savedModel) {
				option.selected = true;
			}
		}
		this._register(dom.addDisposableListener(this._modelSelect, 'change', () => {
			this._storageService.store(SELECTED_MODEL_KEY, this._modelSelect.value, StorageScope.PROFILE, StorageTarget.USER);
		}));

		this._inputArea = dom.append(inputRow, dom.$<HTMLTextAreaElement>('textarea'));
		this._inputArea.rows = 3;
		this._inputArea.placeholder = localize('ccide.chat.placeholder', "Ask Claude...");
		this._register(dom.addDisposableListener(this._inputArea, 'keydown', (e: KeyboardEvent) => {
			if (e.key === 'Enter' && !e.shiftKey) {
				e.preventDefault();
				this._onSubmit();
			}
		}));

		this._sendButton = dom.append(inputRow, dom.$<HTMLButtonElement>('button'));
		this._sendButton.textContent = localize('ccide.chat.send', "Send");
		this._register(dom.addDisposableListener(this._sendButton, 'click', () => this._onSubmit()));

		this._cancelButton = dom.append(inputRow, dom.$<HTMLButtonElement>('button.cancel-button'));
		this._cancelButton.textContent = localize('ccide.chat.cancel', "Cancel");
		this._cancelButton.style.display = 'none';
		this._register(dom.addDisposableListener(this._cancelButton, 'click', () => {
			this._cancelFn?.();
		}));

		const debugToggle = dom.append(inputRow, dom.$<HTMLButtonElement>('button.debug-toggle'));
		debugToggle.textContent = localize('ccide.chat.debug', "Debug");
		this._register(dom.addDisposableListener(debugToggle, 'click', () => {
			this._debugVisible = !this._debugVisible;
			this._debugPanel.style.display = this._debugVisible ? '' : 'none';
			debugToggle.classList.toggle('active', this._debugVisible);
		}));
	}

	private _log(level: LogLevel, message: string): void {
		console.log(`[CCIDE ${level}] ${message}`);
		if (!this._debugEntries) {
			return;
		}
		const entry = dom.append(this._debugEntries, dom.$(`.ccide-debug-entry.ccide-debug-${level.toLowerCase()}`));
		const timeEl = dom.append(entry, dom.$('span.ccide-debug-time'));
		const now = new Date();
		timeEl.textContent = `${now.getHours().toString().padStart(2, '0')}:${now.getMinutes().toString().padStart(2, '0')}:${now.getSeconds().toString().padStart(2, '0')}`;
		const msgEl = dom.append(entry, dom.$('span.ccide-debug-msg'));
		msgEl.textContent = message;
		this._debugEntries.scrollTop = this._debugEntries.scrollHeight;
	}

	private async _onSubmit(): Promise<void> {
		const text = this._inputArea.value.trim();
		if (!text || this._isStreaming) {
			return;
		}

		this._inputArea.value = '';
		this._widget.addMessage('user', text);

		const assistantEl = this._widget.addMessage('assistant', '');

		const folders = this._workspaceContextService.getWorkspace().folders;
		const cwd = folders.length > 0 ? folders[0].uri.fsPath : '/';
		const model = this._modelSelect.value as CcideModel;

		this._setStreaming(true);
		this._widget.showLoading(assistantEl);
		this._log('INFO', `Stream started — model: ${model}, cwd: ${cwd}`);

		try {
			const { lines, cancel } = this._claudeCliService.stream(text, model, cwd);
			this._cancelFn = cancel;

			for await (const line of lines) {
				await this._processStreamLine(line, assistantEl);
			}
			this._log('INFO', 'Stream completed');
		} catch (err) {
			const errorMsg = String(err);
			this._log('ERROR', errorMsg);
			this._widget.showError(assistantEl, errorMsg);
		} finally {
			this._cancelFn = undefined;
			this._widget.hideLoading(assistantEl);
			this._setStreaming(false);
		}
	}

	private async _processStreamLine(line: CcideStreamLine, assistantEl: HTMLElement): Promise<void> {
		switch (line.type) {
			case 'assistant': {
				for (const block of line.message.content) {
					if (block.type === 'text') {
						this._widget.appendToMessage(assistantEl, block.text);
						this._log('INFO', `Received text chunk (${block.text.length} chars)`);
					} else if (block.type === 'tool_use') {
						this._log('INFO', `tool_use: ${block.name} id=${block.id} input=${JSON.stringify(block.input)}`);
						await this._onToolUse(block.id, block.name, block.input as Record<string, unknown>);
					}
				}
				break;
			}
			case 'user': {
				for (const block of line.message.content) {
					if (block.type === 'tool_result') {
						this._log('INFO', `tool_result: tool_use_id=${block.tool_use_id} result_type=${line.tool_use_result?.type}`);
						await this._onToolResult(block.tool_use_id, assistantEl, line.tool_use_result);
					}
				}
				break;
			}
			case 'result': {
				if (line.subtype === 'error' && line.error) {
					this._log('ERROR', line.error);
					this._widget.showError(assistantEl, line.error);
				}
				break;
			}
		}
	}

	private async _onToolUse(id: string, name: string, input: Record<string, unknown>): Promise<void> {
		const nameLower = name.toLowerCase();
		if (!nameLower.includes('write') && !nameLower.includes('edit')) {
			return;
		}

		const filePath = (input['file_path'] ?? input['path']) as string | undefined;
		if (!filePath) {
			this._log('WARN', `tool_use ${name}: no file_path in input`);
			return;
		}

		const cwd = this._workspaceContextService.getWorkspace().folders[0]?.uri.fsPath ?? '/';
		const uri = filePath.startsWith('/') ? URI.file(filePath) : URI.file(`${cwd}/${filePath}`);

		try {
			const content = await this._fileService.readFile(uri);
			this._pendingEdits.set(id, { uri, originalContent: content.value.toString() });
			this._log('INFO', `Snapshot saved for ${uri.fsPath}`);
		} catch {
			this._log('WARN', `Could not read ${uri.fsPath} — new file?`);
			this._pendingEdits.set(id, { uri, originalContent: '' });
		}
	}

	private async _onToolResult(
		toolUseId: string,
		assistantEl: HTMLElement,
		toolUseResult?: Record<string, unknown>,
	): Promise<void> {
		const pending = this._pendingEdits.get(toolUseId);
		if (!pending) {
			return;
		}
		this._pendingEdits.delete(toolUseId);

		const { uri, originalContent } = pending;

		try {
			const modifiedFileContent = await this._fileService.readFile(uri);
			const modifiedContent = modifiedFileContent.value.toString();

			const originalFromResult = (toolUseResult?.['originalFile'] as string | null | undefined) ?? originalContent;

			await this._fileService.writeFile(uri, VSBuffer.fromString(originalFromResult));
			await this._textFileService.revert(uri);

			const entry = this.instantiationService.createInstance(CcideModifiedEntry, uri, modifiedContent);
			this._diffIntegration.registerEntry(entry);

			const fileName = uri.path.split('/').pop() ?? uri.fsPath;
			this._widget.appendToMessage(assistantEl, `\n\n*Proposed changes to \`${fileName}\` — open the file to review.*`);
			this._log('INFO', `Diff entry registered for ${uri.fsPath}`);
		} catch (err) {
			this._log('ERROR', `Failed to register diff entry for ${uri.fsPath}: ${err}`);
		}
	}

	private _setStreaming(streaming: boolean): void {
		this._isStreaming = streaming;
		this._inputArea.disabled = streaming;
		this._sendButton.disabled = streaming;
		this._cancelButton.style.display = streaming ? '' : 'none';
	}

	protected override layoutBody(height: number, width: number): void {
		super.layoutBody(height, width);
	}
}

const ccideViewIcon = registerIcon('ccide-view-icon', Codicon.sparkle, localize('ccideViewIcon', 'View icon of the Ccide chat view.'));

export const CCIDE_VIEW_CONTAINER = Registry.as<IViewContainersRegistry>(ViewExtensions.ViewContainersRegistry).registerViewContainer({
	id: CCIDE_VIEW_CONTAINER_ID,
	title: localize2('ccide.viewContainer.label', "Ccide"),
	icon: ccideViewIcon,
	ctorDescriptor: new SyncDescriptor(ViewPaneContainer, [CCIDE_VIEW_CONTAINER_ID, { mergeViewWithContainerWhenSingleView: true }]),
	storageId: CCIDE_VIEW_CONTAINER_ID,
	hideIfEmpty: true,
	order: 100,
}, ViewContainerLocation.AuxiliaryBar, { doNotRegisterOpenCommand: true });

Registry.as<IViewsRegistry>(ViewExtensions.ViewsRegistry).registerViews([{
	id: CCIDE_CHAT_VIEW_ID,
	containerIcon: ccideViewIcon,
	name: localize2('ccide.chatView.label', "Ccide Chat"),
	ctorDescriptor: new SyncDescriptor(CcideChatViewPane),
	canToggleVisibility: true,
	canMoveView: true,
	hideByDefault: false,
}], CCIDE_VIEW_CONTAINER);
