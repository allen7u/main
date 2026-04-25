# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

A single-page web application for analyzing WeChat chat history exports. Supports Excel exports (`.xlsx`, `.xls`) and plain text logs (`.txt`). Provides message statistics heatmaps, keyword frequency analysis, and message content browsing.

## Running the Application

No build step required. Serve `index.html` via any static server:
- `python -m http.server 8000` then open `http://localhost:8000`
- Or open `index.html` directly in a browser (some browsers may block Web Workers without a server)

## Architecture

### Core Files
- [index.html](index.html) — Single HTML entry point with UI structure
- [app.js](app.js) — Main application logic (~1600 lines)
- [excel-worker.js](excel-worker.js) — Web Worker for Excel parsing (off-main-thread)
- [styles.css](styles.css) — CSS with theme variables (light/dark)
- `xlsx.full.min.js` — SheetJS library for Excel parsing (vendored)

### Data Model

A **session** object represents one imported chat file:
```js
{
  id: filename,
  wxid, nickname, remark,    // metadata from Excel row 2
  messages: [{ seq, time, senderNickname, senderWxid, senderRemark, senderRole, msgType, content, _charCount }],
  _groupCache, _keywordCache, _charTotalCache, _sortedCache, _msgMaxCache  // computed caches
}
```

### Key Patterns

**Time Scale System**: Messages are grouped by scale (`year|month|week|day|hour|minute`). The global scale selector in the header affects all tabs. Time keys use ISO-ish formats (`2024-03`, `2024-W12`, `2024-03-15`, `2024-03-15 14时`).

**Multi-Level Caching**: Each session caches:
- `_groupCache`: messages grouped by time scale
- `_keywordCache`: keyword extraction results by (scale, period, topN, minCount)
- `_charTotalCache`: character totals by (scale, period)
- `_sortedCache`: sorted message arrays by (scale, period)

**Chinese Word Segmentation**: Uses `Intl.Segmenter('zh-CN', {granularity:'word'})` when available, falls back to CJK bigram extraction. Stopwords filtered via a large `STOPWORDS` Set (pronouns, particles, common verbs, etc.).

**Lazy Loading**: Both keyword cards and content messages use IntersectionObserver + batched rendering (`KW_LAZY_BATCH_SIZE=16`, `CONTENT_LAZY_BATCH_SIZE=250`).

**Web Worker**: Excel parsing runs in `excel-worker.js` to keep UI responsive. Falls back to main-thread parsing if Worker fails.

### Tab Navigation Flow

1. **Message Count** (heatmap): Click a cell → navigates to Keywords tab with that period selected
2. **Keywords** (cards): Click a card → navigates to Content tab with that period selected
3. **Content** (messages): Scrollable list with wheel-zone overlays for period navigation and font size adjustment

### File Format Expectations

**Excel (WeChat export)**: Row 2 contains session metadata (wxid at col 1, nickname at col 3, remark at col 5). Rows 5+ are messages (time at col 1, content at col 7).

**TXT (single-user)**: Each line = `content<TAB or 2+ spaces>YYYY-MM-DD HH:MM:SS`. Filename (without extension) becomes the username.