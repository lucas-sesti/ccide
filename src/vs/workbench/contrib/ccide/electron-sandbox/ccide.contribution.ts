/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

// Service implementations (electron-sandbox, uses IPC to main process)
import './ccideCliService.js';
import './ccideApiService.js';

// SCM — commit message action (uses IPC for git diff)
import './ccideCommitMessage.js';
