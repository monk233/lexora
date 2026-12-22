// @ts-nocheck
'use client';

import { CommentPlugin } from '@platejs/comment/react';

/**
 * Lexora notes do not enable inline comment threads, but Plate's official
 * AIMenu imports `commentPlugin` for its optional comment cleanup branch.
 * Exporting the real plugin keeps that import valid; the plugin is not added
 * to NOTES_PLATE_PLUGINS and the Comment AI menu item is hidden below.
 */
export const commentPlugin = CommentPlugin;
