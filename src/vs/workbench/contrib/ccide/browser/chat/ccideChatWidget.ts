/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import * as dom from '../../../../../base/browser/dom.js';
import { Disposable, DisposableStore } from '../../../../../base/common/lifecycle.js';
import { IMarkdownRendererService } from '../../../../../platform/markdown/browser/markdownRenderer.js';
import { MarkdownString } from '../../../../../base/common/htmlContent.js';

export class CcideChatWidget extends Disposable {

	private readonly _messagesContainer: HTMLElement;
	private readonly _messageDisposables = this._register(new DisposableStore());

	constructor(
		container: HTMLElement,
		private readonly _markdownRendererService: IMarkdownRendererService,
	) {
		super();
		this._messagesContainer = dom.prepend(container, dom.$('.messages-list'));
	}

	addMessage(role: 'user' | 'assistant', text: string): HTMLElement {
		const itemClass = role === 'user' ? 'ccide-request' : 'ccide-response';
		const itemContainer = dom.append(this._messagesContainer, dom.$(`.ccide-item-container.${itemClass}`));

		const header = dom.append(itemContainer, dom.$('.ccide-header'));
		const avatarContainer = dom.append(header, dom.$('.ccide-avatar-container'));
		const avatar = dom.append(avatarContainer, dom.$('.ccide-avatar'));
		avatar.textContent = role === 'user' ? 'U' : 'A';

		const username = dom.append(header, dom.$('h3.ccide-username'));
		username.textContent = role === 'user' ? 'You' : 'Claude';

		const valueEl = dom.append(itemContainer, dom.$('.ccide-value'));
		if (text) {
			this._renderMarkdown(valueEl, text);
		}

		this._scrollToBottom();
		return itemContainer;
	}

	appendToMessage(itemContainer: HTMLElement, text: string): void {
		const valueEl = itemContainer.querySelector('.ccide-value') as HTMLElement;
		if (!valueEl) {
			return;
		}
		const existing = itemContainer.dataset.rawText ?? '';
		const updated = existing + text;
		itemContainer.dataset.rawText = updated;
		dom.clearNode(valueEl);
		this._renderMarkdown(valueEl, updated);
		this._scrollToBottom();
	}

	showLoading(itemContainer: HTMLElement): void {
		const existing = itemContainer.querySelector('.ccide-loading-bar');
		if (!existing) {
			dom.append(itemContainer, dom.$('.ccide-loading-bar'));
		}
	}

	hideLoading(itemContainer: HTMLElement): void {
		const bar = itemContainer.querySelector('.ccide-loading-bar');
		bar?.remove();
	}

	showError(itemContainer: HTMLElement, errorText: string): void {
		this.hideLoading(itemContainer);
		const errorBox = dom.append(itemContainer, dom.$('.ccide-error-box'));
		const icon = dom.append(errorBox, dom.$('span.ccide-error-icon'));
		icon.textContent = '⚠';
		const msg = dom.append(errorBox, dom.$('span.ccide-error-msg'));
		msg.textContent = errorText;
		this._scrollToBottom();
	}

	private _renderMarkdown(container: HTMLElement, text: string): void {
		const md = new MarkdownString(text);
		const rendered = this._markdownRendererService.render(md);
		this._messageDisposables.add(rendered);
		container.appendChild(rendered.element);
	}

	private _scrollToBottom(): void {
		this._messagesContainer.scrollTop = this._messagesContainer.scrollHeight;
	}
}
