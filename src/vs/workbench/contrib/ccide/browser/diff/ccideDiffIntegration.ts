/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import "../media/ccide.css";
import {
	getTotalHeight,
	getTotalWidth,
} from "../../../../../base/browser/dom.js";
import {
	Disposable,
	DisposableStore,
	MutableDisposable,
	toDisposable,
} from "../../../../../base/common/lifecycle.js";
import {
	autorun,
	IObservable,
	IReader,
	observableValue,
} from "../../../../../base/common/observable.js";
import { isEqual } from "../../../../../base/common/resources.js";
import { themeColorFromId } from "../../../../../base/common/themables.js";
import { URI } from "../../../../../base/common/uri.js";
import {
	ICodeEditor,
	IOverlayWidget,
	IOverlayWidgetPosition,
	IViewZone,
} from "../../../../../editor/browser/editorBrowser.js";
import { observableCodeEditor } from "../../../../../editor/browser/observableCodeEditor.js";
import {
	IBulkEditService,
	ResourceTextEdit,
} from "../../../../../editor/browser/services/bulkEditService.js";
import {
	LineSource,
	renderLines,
	RenderOptions,
} from "../../../../../editor/browser/widget/diffEditor/components/diffEditorViewZones/renderLines.js";
import {
	diffAddDecoration,
	diffWholeLineAddDecoration,
} from "../../../../../editor/browser/widget/diffEditor/registrations.contribution.js";
import { EditorOption } from "../../../../../editor/common/config/editorOptions.js";
import { Range } from "../../../../../editor/common/core/range.js";
import { IDocumentDiff } from "../../../../../editor/common/diff/documentDiffProvider.js";

import { IEditorDecorationsCollection } from "../../../../../editor/common/editorCommon.js";
import {
	IModelDeltaDecoration,
	ITextModel,
	MinimapPosition,
	OverviewRulerLane,
	TrackedRangeStickiness,
} from "../../../../../editor/common/model.js";
import { ModelDecorationOptions } from "../../../../../editor/common/model/textModel.js";
import { IEditorWorkerService } from "../../../../../editor/common/services/editorWorker.js";
import { IModelService } from "../../../../../editor/common/services/model.js";
import {
	InlineDecoration,
	InlineDecorationType,
} from "../../../../../editor/common/viewModel/inlineDecorations.js";
import { localize } from "../../../../../nls.js";
import { IEditorService } from "../../../../services/editor/common/editorService.js";
import {
	overviewRulerAddedForeground,
	overviewRulerDeletedForeground,
	overviewRulerModifiedForeground,
	minimapGutterAddedBackground,
	minimapGutterDeletedBackground,
	minimapGutterModifiedBackground,
} from "../../../scm/common/quickDiff.js";
import {
	ICcideDiffIntegration,
	ICcideModifiedEntry,
} from "../../common/ccide.js";
import { IViewZoneChangeAccessor } from "../../../../../editor/browser/editorBrowser.js";

export class CcideModifiedEntry
	extends Disposable
	implements ICcideModifiedEntry
{
	readonly originalURI: URI;
	readonly modifiedModel: ITextModel;

	private readonly _diffInfo = observableValue<IDocumentDiff | null>(
		this,
		null,
	);
	readonly diffInfo: IObservable<IDocumentDiff | null> = this._diffInfo;

	private readonly _state = observableValue<
		"modified" | "accepted" | "rejected"
	>(this, "modified");
	readonly state: IObservable<"modified" | "accepted" | "rejected"> =
		this._state;

	private readonly _originalContent: string;
	get originalContent(): string {
		return this._originalContent;
	}

	constructor(
		originalURI: URI,
		modifiedContent: string,
		@IModelService private readonly _modelService: IModelService,
		@IEditorWorkerService
		private readonly _editorWorkerService: IEditorWorkerService,
		@IBulkEditService private readonly _bulkEditService: IBulkEditService,
	) {
		super();
		this.originalURI = originalURI;
		const origModel = this._modelService.getModel(originalURI);
		this._originalContent = origModel?.getValue() ?? "";
		const modifiedURI = URI.parse("ccide://modified/" + originalURI.path);
		const existing = this._modelService.getModel(modifiedURI);
		if (existing) {
			existing.dispose();
		}
		this.modifiedModel = this._modelService.createModel(
			modifiedContent,
			null,
			modifiedURI,
		);
		this._register(toDisposable(() => this.modifiedModel.dispose()));
		this._computeDiff();
	}

	private async _computeDiff(): Promise<void> {
		const diff = await this._editorWorkerService.computeDiff(
			this.originalURI,
			this.modifiedModel.uri,
			{
				ignoreTrimWhitespace: false,
				maxComputationTimeMs: 5000,
				computeMoves: false,
			},
			"advanced",
		);
		if (!this._store.isDisposed && diff) {
			this._diffInfo.set(diff, undefined);
		}
	}

	accept(): void {
		if (this._state.get() !== "modified") {
			return;
		}
		const modifiedContent = this.modifiedModel.getValue();
		this._bulkEditService.apply([
			new ResourceTextEdit(this.originalURI, {
				range: {
					startLineNumber: 1,
					startColumn: 1,
					endLineNumber: Number.MAX_SAFE_INTEGER,
					endColumn: Number.MAX_SAFE_INTEGER,
				},
				text: modifiedContent,
			}),
		]);
		this._state.set("accepted", undefined);
	}

	reject(): void {
		if (this._state.get() !== "modified") {
			return;
		}
		this._state.set("rejected", undefined);
	}

	restoreModified(): void {
		if (this._state.get() !== "accepted") {
			return;
		}
		this._state.set("modified", undefined);
		this._computeDiff();
	}
}

export class CcideDiffEditorIntegration
	extends Disposable
	implements ICcideDiffIntegration
{
	static readonly ID = "workbench.contrib.ccideDiffEditorIntegration";

	declare readonly _serviceBrand: undefined;

	private readonly _entries = new Map<string, ICcideModifiedEntry>();
	private readonly _editorIntegration = this._register(
		new MutableDisposable<DisposableStore>(),
	);

	constructor(@IEditorService private readonly _editorService: IEditorService) {
		super();
		this._register(
			this._editorService.onDidActiveEditorChange(() =>
				this._onActiveEditorChanged(),
			),
		);
	}

	registerEntry(entry: ICcideModifiedEntry): void {
		const key = entry.originalURI.toString();
		const previous = this._entries.get(key);
		if (previous instanceof Disposable) {
			previous.dispose();
		}
		this._entries.set(key, entry);

		const sub = autorun((r: IReader) => {
			const state = entry.state.read(r);
			if (state === "rejected") {
				this._entries.delete(key);
				sub.dispose();
				this._onActiveEditorChanged();
			} else if (state === "accepted") {
				this._onActiveEditorChanged();
			}
		});

		this._onActiveEditorChanged();
	}

	private _onActiveEditorChanged(): void {
		this._editorIntegration.clear();

		const editor = this._editorService.activeTextEditorControl as
			| ICodeEditor
			| undefined;
		if (!editor?.getModel) {
			return;
		}
		const model = editor.getModel();
		if (!model) {
			return;
		}

		const entry = this._entries.get(model.uri.toString());
		if (!entry) {
			return;
		}

		const store = new DisposableStore();
		this._editorIntegration.value = store;
		this._setupEditorDecorations(editor, entry, store);
	}

	private _setupEditorDecorations(
		editor: ICodeEditor,
		entry: ICcideModifiedEntry,
		store: DisposableStore,
	): void {
		const codeEditorObs = observableCodeEditor(editor);
		const diffVisualDecorations: IEditorDecorationsCollection =
			editor.createDecorationsCollection();
		store.add(toDisposable(() => diffVisualDecorations.clear()));

		let viewZoneIds: string[] = [];
		const hunkWidgets: CcideDiffHunkWidget[] = [];

		store.add(
			toDisposable(() => {
				editor.changeViewZones((accessor: IViewZoneChangeAccessor) => {
					for (const id of viewZoneIds) {
						accessor.removeZone(id);
					}
				});
				viewZoneIds = [];
				for (const w of hunkWidgets) {
					w.dispose();
				}
				hunkWidgets.length = 0;
			}),
		);

		store.add(
			autorun((r: IReader) => {
				const state = entry.state.read(r);
				const diff = entry.diffInfo.read(r);
				if (!diff || state !== "modified") {
					diffVisualDecorations.clear();
					return;
				}

				const currentModel = codeEditorObs.model.read(r);
				if (!currentModel || !isEqual(currentModel.uri, entry.originalURI)) {
					diffVisualDecorations.clear();
					return;
				}

				codeEditorObs.getOption(EditorOption.fontInfo).read(r);
				codeEditorObs.getOption(EditorOption.lineHeight).read(r);

				this._renderDiff(
					editor,
					entry,
					diff,
					diffVisualDecorations,
					viewZoneIds,
					hunkWidgets,
				);
			}),
		);

		const model = editor.getModel();
		if (model) {
			store.add(
				model.onDidChangeContent(() => {
					if (entry.state.get() === "accepted") {
						const currentContent = model.getValue();
						if (currentContent === entry.originalContent) {
							entry.restoreModified();
						}
					}
				}),
			);
		}
	}

	private _renderDiff(
		editor: ICodeEditor,
		entry: ICcideModifiedEntry,
		diff: IDocumentDiff,
		decoCollection: IEditorDecorationsCollection,
		viewZoneIds: string[],
		hunkWidgets: CcideDiffHunkWidget[],
	): void {
		for (const w of hunkWidgets) {
			w.dispose();
		}
		hunkWidgets.length = 0;

		const chatDiffAddDecoration = ModelDecorationOptions.createDynamic({
			...diffAddDecoration,
			stickiness: TrackedRangeStickiness.NeverGrowsWhenTypingAtEdges,
		});
		const chatDiffWholeLineAddDecoration = ModelDecorationOptions.createDynamic(
			{
				...diffWholeLineAddDecoration,
				stickiness: TrackedRangeStickiness.NeverGrowsWhenTypingAtEdges,
			},
		);
		const createOverviewDecoration = (
			overviewRulerColor: string,
			minimapColor: string,
		) => {
			return ModelDecorationOptions.createDynamic({
				description: "ccide-diff-decoration",
				overviewRuler: {
					color: themeColorFromId(overviewRulerColor),
					position: OverviewRulerLane.Left,
				},
				minimap: {
					color: themeColorFromId(minimapColor),
					position: MinimapPosition.Gutter,
				},
			});
		};
		const modifiedDecoration = createOverviewDecoration(
			overviewRulerModifiedForeground,
			minimapGutterModifiedBackground,
		);
		const addedDecoration = createOverviewDecoration(
			overviewRulerAddedForeground,
			minimapGutterAddedBackground,
		);
		const deletedDecoration = createOverviewDecoration(
			overviewRulerDeletedForeground,
			minimapGutterDeletedBackground,
		);

		editor.changeViewZones((accessor: IViewZoneChangeAccessor) => {
			for (const id of viewZoneIds) {
				accessor.removeZone(id);
			}
			viewZoneIds.length = 0;

			const visualDecorations: IModelDeltaDecoration[] = [];
			const modifiedModel = entry.modifiedModel;
			const mightContainNonBasicASCII =
				modifiedModel.mightContainNonBasicASCII();
			const mightContainRTL = modifiedModel.mightContainRTL();
			const renderOptions = RenderOptions.fromEditor(editor);

			for (const change of diff.changes) {
				const modifiedRange = change.modified;

				// Decorations on the editor (which shows the original file):
				// - deleted/changed lines highlighted in the original
				for (const inner of change.innerChanges || []) {
					if (!inner.originalRange.isEmpty()) {
						visualDecorations.push({
							range: inner.originalRange,
							options: chatDiffAddDecoration,
						});
					}
				}

				if (!change.original.isEmpty) {
					visualDecorations.push({
						range: change.original.toInclusiveRange()!,
						options: chatDiffWholeLineAddDecoration,
					});
				}

				if (change.original.isEmpty) {
					// pure insertion: mark the line before where content will appear
					visualDecorations.push({
						range: new Range(
							change.original.startLineNumber,
							1,
							change.original.startLineNumber,
							1,
						),
						options: addedDecoration,
					});
				} else if (change.modified.isEmpty) {
					// pure deletion
					visualDecorations.push({
						range: change.original.toInclusiveRange()!,
						options: deletedDecoration,
					});
				} else {
					// modification
					visualDecorations.push({
						range: change.original.toInclusiveRange()!,
						options: modifiedDecoration,
					});
				}

				// View zones show the new (modified) content that doesn't exist yet in the editor
				if (!modifiedRange.isEmpty) {
					modifiedModel.tokenization.forceTokenization(
						Math.max(1, modifiedRange.endLineNumberExclusive - 1),
					);
					const source = new LineSource(
						modifiedRange.mapToLineArray((l: number) =>
							modifiedModel.tokenization.getLineTokens(l),
						),
						[],
						mightContainNonBasicASCII,
						mightContainRTL,
					);

					const decorations: InlineDecoration[] = [];
					for (const inner of change.innerChanges || []) {
						if (!inner.modifiedRange.isEmpty()) {
							decorations.push(
								new InlineDecoration(
									inner.modifiedRange.delta(
										-(change.modified.startLineNumber - 1),
									),
									diffAddDecoration.className!,
									InlineDecorationType.Regular,
								),
							);
						}
					}

					const domNode = document.createElement("div");
					domNode.className =
						"ccide-modified-zone view-lines line-insert monaco-mouse-cursor-text";
					const result = renderLines(
						source,
						renderOptions,
						decorations,
						domNode,
					);

					const viewZoneData: IViewZone = {
						afterLineNumber: change.original.endLineNumberExclusive - 1,
						heightInLines: result.heightInLines,
						domNode,
						ordinal: 50000 + 2,
					};
					viewZoneIds.push(accessor.addZone(viewZoneData));
				}
			}

			decoCollection.set(visualDecorations);

			if (diff.changes.length === 1) {
				hunkWidgets.push(
					new CcideDiffHunkWidget(
						editor,
						entry,
						diff.changes[0].original.startLineNumber,
						"inline",
					),
				);
			} else if (diff.changes.length > 1) {
				hunkWidgets.push(new CcideDiffHunkWidget(editor, entry, 0, "floating"));
			}
		});
	}
}

class CcideDiffHunkWidget implements IOverlayWidget {
	private static _idPool = 0;
	private readonly _id = `ccide-diff-hunk-widget-${CcideDiffHunkWidget._idPool++}`;
	private readonly _domNode: HTMLElement;
	private _position: IOverlayWidgetPosition | undefined;
	private _removed = false;
	private readonly _disposables = new DisposableStore();

	constructor(
		private readonly _editor: ICodeEditor,
		private readonly _entry: ICcideModifiedEntry,
		private _startLineNumber: number,
		private readonly _mode: "inline" | "floating",
	) {
		this._domNode = document.createElement("div");
		this._domNode.className = "ccide-diff-hunk-widget " + _mode;
		let shortcutLabel = document.createElement("span");

		const acceptBtn = document.createElement("button");
		acceptBtn.className = "ccide-hunk-btn ccide-hunk-accept";
		acceptBtn.textContent = `${localize("ccide.hunk.accept", "Accept")} `;
		shortcutLabel = document.createElement("span");
		shortcutLabel.className = "shortcut-label";
		shortcutLabel.textContent = "⌥⏎";
		acceptBtn.appendChild(shortcutLabel);
		acceptBtn.onclick = () => {
			this._entry.accept();
			this._editor.focus();
		};

		const rejectBtn = document.createElement("button");
		rejectBtn.className = "ccide-hunk-btn ccide-hunk-reject";
		rejectBtn.textContent = localize("ccide.hunk.reject", "Reject");
		shortcutLabel = document.createElement("span");
		shortcutLabel.className = "shortcut-label shortcut-label--reject";
		shortcutLabel.textContent = "⇧⌥⌫";
		rejectBtn.appendChild(shortcutLabel);
		rejectBtn.onclick = () => {
			this._entry.reject();
			this._editor.focus();
		};

		this._domNode.appendChild(acceptBtn);
		this._domNode.appendChild(rejectBtn);

		if (_mode === "inline") {
			this._disposables.add(
				this._editor.onDidScrollChange(() => this._layout()),
			);
		}

		this._layout();
		this._editor.addOverlayWidget(this);
	}

	private _layout(): void {
		const { contentLeft, contentWidth, verticalScrollbarWidth, height } =
			this._editor.getLayoutInfo();
		const widgetWidth = getTotalWidth(this._domNode);

		if (this._mode === "inline") {
			const lineHeight = this._editor.getOption(EditorOption.lineHeight);
			const scrollTop = this._editor.getScrollTop();
			this._position = {
				stackOrdinal: 1,
				preference: {
					top:
						this._editor.getTopForLineNumber(this._startLineNumber) -
						scrollTop -
						lineHeight,
					left:
						contentLeft +
						contentWidth -
						(2 * verticalScrollbarWidth + widgetWidth),
				},
			};
		} else {
			const widgetHeight = getTotalHeight(this._domNode);
			this._position = {
				stackOrdinal: 2,
				preference: {
					top: height - widgetHeight - 16,
					left: contentLeft + contentWidth / 2 - widgetWidth / 2,
				},
			};
		}

		if (this._removed) {
			this._removed = false;
			this._editor.addOverlayWidget(this);
		} else {
			this._editor.layoutOverlayWidget(this);
		}
	}

	getId(): string {
		return this._id;
	}

	getDomNode(): HTMLElement {
		return this._domNode;
	}

	getPosition(): IOverlayWidgetPosition | null {
		return this._position ?? null;
	}

	dispose(): void {
		this._disposables.dispose();
		this._editor.removeOverlayWidget(this);
		this._removed = true;
	}
}
