'use strict';

// ═══════════════════════════════════════════════════════
//  Constants
// ═══════════════════════════════════════════════════════
const SCALES = ['year', 'month', 'week', 'day', 'hour', 'minute'];
const SCALE_LABELS = { year:'年', month:'月', week:'周', day:'日', hour:'时', minute:'分' };
const SCALE_ORDER  = { year: 0, month: 1, week: 2, day: 3, hour: 4, minute: 5 };
const KW_LAZY_BATCH_SIZE = 16;
const CONTENT_LAZY_BATCH_SIZE = 250;

const STOPWORDS = new Set([
  // 代词
  '我','你','他','她','它','我们','你们','他们','她们','它们','自己','大家',
  // 指示词
  '这','那','这个','那个','这些','那些','这里','那里','这么','那么',
  '这样','那样','这儿','那儿','此','该',
  // 疑问词
  '谁','什么','哪','哪里','哪个','哪些','怎么','怎样','多少','几','为什么','如何',
  // 助词
  '的','地','得','了','着','过','吗','呢','啊','哦','嗯','呀','吧','啦',
  '嘛','哈','呵','哟','哎','哇','喔','哈哈','哈哈哈','呵呵','嘻嘻','嘿嘿',
  '哦哦','嗯嗯','啊啊','哎哎',
  // 介词/连词
  '在','从','到','向','对','为','以','用','按','由','跟','与','和','及',
  '而','或','但','虽','如','若','当','因','所','虽然','但是','因为','所以',
  '然而','不过','而且','并且','如果','即使','尽管','只要','只有',
  '除非','无论','不论','不管','于是','因此','从而',
  // 副词
  '就','才','都','又','也','还','只','不','没','已经','还是','只是','还有',
  '非常','很','太','更','最','真','挺','比较','相当','一直','一定','必须',
  '应该','可以','可能','也许','大概','确实','果然','其实','本来','原来',
  '终于','竟然','居然','忽然','突然','反而','反正',
  // 常见动词（高频但无分析价值）
  '是','有','说','要','去','来','会','能','知道','觉得','感觉','认为',
  '想','看','做','用','给','让','把','被','使','叫','像',
  // 时间词
  '今天','明天','昨天','今年','去年','明年','现在','以前','以后','之前','之后',
  '刚','马上','立刻','已经','曾经','将','早','晚','上午','下午','晚上',
  // 数量词（单字）
  '一','二','三','四','五','六','七','八','九','十','百','千','万','第',
  '个','件','次','种','点','分','条','块','些',
  // 常见低信息短语
  '一个','一下','一些','不是','不行','没有','几个','一点','就是',
  // 英文虚词
  'i','me','my','you','your','he','she','it','we','they','the','a','an',
  'is','are','was','were','be','been','being','have','has','had','do','did',
  'and','or','but','so','as','if','in','on','at','to','for','of','with',
  'this','that','these','those','not','no','yes','ok',
]);

// 非文本消息类型映射
const MSG_TYPE_LABELS = {
  '图片':   '[图片]',
  '语音':   '[语音消息]',
  '视频':   '[视频]',
  '文件':   '[文件]',
  '表情':   '[表情]',
  '动画表情':'[动画表情]',
  '位置':   '[位置]',
  '链接':   '[链接]',
  '音乐':   '[音乐]',
  '小程序': '[小程序]',
  '撤回':   '[撤回消息]',
  '转账':   '[转账]',
  '红包':   '[红包]',
};

// ═══════════════════════════════════════════════════════
//  Utilities
// ═══════════════════════════════════════════════════════
function parseTime(val) {
  if (!val && val !== 0) return null;
  if (val instanceof Date) return isNaN(val) ? null : val;
  if (typeof val === 'number') {
    // Excel serial date (days since 1900-01-01, with leap-year bug)
    const d = new Date(Math.round((val - 25569) * 86400000));
    return isNaN(d) ? null : d;
  }
  if (typeof val === 'string') {
    const cleaned = val.trim().replace(/\//g, '-');
    const d = new Date(cleaned);
    return isNaN(d) ? null : d;
  }
  return null;
}

function pad2(n) { return String(n).padStart(2, '0'); }

function getTimeKey(date, scale) {
  if (!date) return null;
  const y  = date.getFullYear();
  const mo = pad2(date.getMonth() + 1);
  const d  = pad2(date.getDate());
  const h  = pad2(date.getHours());
  const m  = pad2(date.getMinutes());
  switch (scale) {
    case 'year':   return `${y}`;
    case 'month':  return `${y}-${mo}`;
    case 'week': {
      // ISO 8601 week number
      const thu = new Date(date);
      thu.setDate(date.getDate() - ((date.getDay() + 6) % 7) + 3);
      const jan4 = new Date(thu.getFullYear(), 0, 4);
      const wk = 1 + Math.round((thu - jan4) / 604800000);
      return `${thu.getFullYear()}-W${pad2(wk)}`;
    }
    case 'day':    return `${y}-${mo}-${d}`;
    case 'hour':   return `${y}-${mo}-${d} ${h}时`;
    case 'minute': return `${y}-${mo}-${d} ${h}:${m}`;
    default:       return null;
  }
}

function countChars(text) {
  if (!text) return 0;
  return String(text).replace(/\s/g, '').length;
}

function getMsgCharCount(msg) {
  if (msg._charCount == null) msg._charCount = countChars(msg.content);
  return msg._charCount;
}

function fmtNum(n) {
  return n.toLocaleString('zh-CN');
}

function formatDateTime(date) {
  if (!date) return '';
  return `${pad2(date.getMonth()+1)}-${pad2(date.getDate())} ${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

// ═══════════════════════════════════════════════════════
//  Excel Parser
// ═══════════════════════════════════════════════════════
function createSessionShell(fileName, info = []) {
  return {
    id:       fileName,
    filename: fileName,
    wxid:     String(info[1] || '').trim(),
    nickname: String(info[3] || '').trim(),
    remark:   String(info[5] || '').trim(),
    messages: [],
    _groupCache: new Map(),
    _keywordCache: new Map(),
    _charTotalCache: new Map(),
    _sortedCache: new Map(),
    _msgMaxCache: new Map(),
  };
}

function hydrateSession(session) {
  session._groupCache = new Map();
  session._keywordCache = new Map();
  session._charTotalCache = new Map();
  session._sortedCache = new Map();
  session._msgMaxCache = new Map();
  for (const msg of session.messages) {
    if (msg.time && !(msg.time instanceof Date)) msg.time = new Date(msg.time);
    if (msg._charCount == null) msg._charCount = countChars(msg.content);
  }
  return session;
}

function parseExcelBuffer(buffer, fileName) {
  const data = new Uint8Array(buffer);
  const wb   = XLSX.read(data, { type: 'array', cellDates: true, dense: false });
  const ws   = wb.Sheets[wb.SheetNames[0]];
  const rows = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '', raw: true });

  // Row 2 (index 1) — session metadata
  const session = createSessionShell(fileName, rows[1] || []);

  // Rows 5+ (index 4) — messages
  for (let i = 4; i < rows.length; i++) {
    const row = rows[i];
    if (!row || row.every(c => c === '' || c == null)) continue;
    const time = parseTime(row[1]);
    const content = String(row[7] || '');
    session.messages.push({
      seq:            row[0],
      time,
      senderNickname: String(row[2] || '').trim(),
      senderWxid:     String(row[3] || '').trim(),
      senderRemark:   String(row[4] || '').trim(),
      senderRole:     String(row[5] || '').trim(),
      msgType:        String(row[6] || '').trim(),
      content,
      _charCount:     countChars(content),
    });
  }

  return session;
}

function getFileBaseName(fileName) {
  return String(fileName || '').replace(/\.[^.]+$/, '');
}

function getContentFileLabel(session) {
  return getFileBaseName(session.filename || session.id);
}

function parseSingleUserTxt(text, fileName) {
  const username = getFileBaseName(fileName).trim() || fileName;
  const session = createSessionShell(fileName);
  session.nickname = username;
  session.remark = username;

  const normalized = String(text || '').replace(/^\uFEFF/, '');
  const lines = normalized.split(/\r?\n/);

  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i];
    if (!rawLine || !rawLine.trim()) continue;

    const match = rawLine.match(/^(.*?)(?:\t+|\s{2,})(\d{4}[-/]\d{2}[-/]\d{2}\s+\d{2}:\d{2}:\d{2})\s*$/);
    if (!match) throw new Error(`TXT 第 ${i + 1} 行格式不正确`);

    const content = String(match[1] || '');
    const time = parseTime(match[2]);
    if (!time) throw new Error(`TXT 第 ${i + 1} 行时间无法解析`);

    session.messages.push({
      seq: i + 1,
      time,
      senderNickname: username,
      senderWxid: '',
      senderRemark: username,
      senderRole: 'self',
      msgType: 'text',
      content,
      _charCount: countChars(content),
    });
  }

  if (!session.messages.length) throw new Error('TXT 中未解析到任何消息');
  return session;
}

function loadExcelFileInWorker(file, buffer) {
  return new Promise((resolve, reject) => {
    const worker = new Worker('excel-worker.js');
    worker.onmessage = e => {
      worker.terminate();
      const { ok, session, error } = e.data || {};
      if (ok) resolve(hydrateSession(session));
      else reject(new Error(error || 'Worker 解析失败'));
    };
    worker.onerror = e => {
      worker.terminate();
      reject(new Error(e.message || 'Worker 加载失败'));
    };
    worker.postMessage({ fileName: file.name, buffer });
  });
}

async function loadExcelFile(file) {
  let buffer;
  try {
    buffer = await file.arrayBuffer();
  } catch {
    throw new Error('文件读取失败');
  }

  if (window.Worker) {
    try {
      return await loadExcelFileInWorker(file, buffer);
    } catch (err) {
      console.warn('Excel worker failed, falling back to main thread:', err);
    }
  }

  return hydrateSession(parseExcelBuffer(buffer, file.name));
}

async function loadTxtFile(file) {
  let text;
  try {
    text = await file.text();
  } catch {
    throw new Error('TXT 文件读取失败');
  }

  return hydrateSession(parseSingleUserTxt(text, file.name));
}

async function loadSessionFile(file) {
  if (/\.txt$/i.test(file.name)) return loadTxtFile(file);
  if (/\.(xlsx|xls)$/i.test(file.name)) return loadExcelFile(file);
  throw new Error('仅支持 .xlsx / .xls / .txt 文件');
}

// ═══════════════════════════════════════════════════════
//  Analyzer
// ═══════════════════════════════════════════════════════
function groupByScale(messages, scale) {
  const groups = new Map();
  for (const msg of messages) {
    const key = getTimeKey(msg.time, scale);
    if (!key) continue;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(msg);
  }
  return groups;
}

function getGroupedMessages(session, scale) {
  if (!session._groupCache) session._groupCache = new Map();
  if (!session._groupCache.has(scale)) {
    session._groupCache.set(scale, groupByScale(session.messages, scale));
  }
  return session._groupCache.get(scale);
}

function isTextMsg(msgType) {
  if (!msgType) return true;
  const t = msgType.toLowerCase();
  return t === '' || t.includes('文本') || t.includes('text');
}

function getMsgDisplay(msg) {
  if (isTextMsg(msg.msgType)) return msg.content;
  for (const [k, v] of Object.entries(MSG_TYPE_LABELS)) {
    if (msg.msgType.includes(k)) return v;
  }
  return `[${msg.msgType || '未知类型'}]`;
}

// Chinese word segmentation with Intl.Segmenter, fallback to bigrams
let _segmenter = undefined;
function getSegmenter() {
  if (_segmenter !== undefined) return _segmenter;
  try {
    const s = new Intl.Segmenter('zh-CN', { granularity: 'word' });
    const test = [...s.segment('测试分词')];
    _segmenter = test.some(t => t.isWordLike) ? s : null;
  } catch { _segmenter = null; }
  return _segmenter;
}

function extractKeywords(messages, topN = 20, minCount = 1) {
  const textMsgs = messages.filter(m => isTextMsg(m.msgType));
  if (!textMsgs.length) return [];

  const text = textMsgs.map(m => m.content).join('\n');
  const freq = {};
  const seg  = getSegmenter();

  if (seg) {
    for (const s of seg.segment(text)) {
      if (!s.isWordLike) continue;
      const w = s.segment.trim();
      if (w.length < 2) continue;
      if (STOPWORDS.has(w)) continue;
      if (/^[\d\s\p{P}\p{S}]+$/u.test(w)) continue;
      freq[w] = (freq[w] || 0) + 1;
    }
  } else {
    // Bigram fallback
    const cjk = text.replace(/[^\u4e00-\u9fff\u3400-\u4dbf]/g, ' ');
    const tokens = cjk.split(/\s+/).filter(Boolean);
    for (const tok of tokens) {
      for (let i = 0; i < tok.length - 1; i++) {
        const bi = tok.slice(i, i + 2);
        if (!/^[\u4e00-\u9fff]{2}$/.test(bi)) continue;
        if (STOPWORDS.has(bi)) continue;
        freq[bi] = (freq[bi] || 0) + 1;
      }
    }
  }

  return Object.entries(freq)
    .filter(([, count]) => count >= minCount)
    .sort((a, b) => b[1] - a[1])
    .slice(0, topN)
    .map(([word, count]) => ({ word, count }));
}

function getCachedKeywords(session, scale, period, messages, topN, minCount) {
  if (!session._keywordCache) session._keywordCache = new Map();
  const key = `${scale}\u0001${period}\u0001${topN}\u0001${minCount}`;
  if (!session._keywordCache.has(key)) {
    session._keywordCache.set(key, extractKeywords(messages, topN, minCount));
  }
  return session._keywordCache.get(key);
}

function getCachedCharTotal(session, scale, period, messages) {
  if (!session._charTotalCache) session._charTotalCache = new Map();
  const key = `${scale}\u0001${period}`;
  if (!session._charTotalCache.has(key)) {
    session._charTotalCache.set(
      key,
      messages.reduce((sum, msg) => sum + getMsgCharCount(msg), 0)
    );
  }
  return session._charTotalCache.get(key);
}

function getSortedMessages(session, scale, period) {
  if (!session._sortedCache) session._sortedCache = new Map();
  const key = `${scale}\u0001${period}`;
  if (!session._sortedCache.has(key)) {
    const groups = getGroupedMessages(session, scale);
    const msgs = (groups.get(period) || []).slice().sort(
      (a, b) => (a.time?.getTime() || 0) - (b.time?.getTime() || 0)
    );
    session._sortedCache.set(key, msgs);
  }
  return session._sortedCache.get(key);
}

function getHighlightKeywords(session, scale, period, count) {
  const msgs = getSortedMessages(session, scale, period);
  if (!msgs.length) return [];
  const kws = extractKeywords(msgs, count, 1);
  return kws.map(k => k.word);
}

function getKeywordMarkHtml(keywordHtml, index, decayPercent) {
  const decayFactor = (100 - decayPercent) / 100;
  const baseAlpha = 0.85;
  const alpha = baseAlpha * Math.pow(decayFactor, index);
  const style = `background: rgba(255, 235, 150, ${alpha.toFixed(2)}); border-radius: 2px; padding: 0 1px;`;
  return `<mark style="${style}">${keywordHtml}</mark>`;
}

function applyKeywordHighlight(text, keywords, decayPercent) {
  if (!keywords.length || !text) return escHtml(text);
  const escaped = escHtml(text);
  let result = escaped;
  for (let i = 0; i < keywords.length; i++) {
    const kw = keywords[i];
    const escapedKw = escHtml(kw);
    if (!escapedKw) continue;
    const mark = getKeywordMarkHtml(escapedKw, i, decayPercent);
    result = result.split(escapedKw).join(mark);
  }
  return result;
}

function applyKeywordHighlightToHtml(html, keywords, decayPercent) {
  if (!keywords.length || !html) return html;

  const template = document.createElement('template');
  template.innerHTML = html;
  const walker = document.createTreeWalker(template.content, NodeFilter.SHOW_TEXT);
  const textNodes = [];
  let node = walker.nextNode();
  while (node) {
    const parentTag = node.parentElement?.tagName?.toLowerCase();
    if (!['code', 'pre', 'script', 'style', 'mark'].includes(parentTag)) {
      textNodes.push(node);
    }
    node = walker.nextNode();
  }

  for (const textNode of textNodes) {
    let result = escHtml(textNode.nodeValue);
    let changed = false;
    for (let i = 0; i < keywords.length; i++) {
      const escapedKw = escHtml(keywords[i]);
      if (!escapedKw || !result.includes(escapedKw)) continue;
      result = result.split(escapedKw).join(getKeywordMarkHtml(escapedKw, i, decayPercent));
      changed = true;
    }
    if (!changed) continue;

    const replacement = document.createElement('template');
    replacement.innerHTML = result;
    textNode.replaceWith(replacement.content);
  }

  return template.innerHTML;
}

function sanitizeMarkdownUrl(url) {
  const trimmed = String(url || '').trim();
  if (/^(https?:|mailto:|#)/i.test(trimmed)) return trimmed;
  return '';
}

function renderMarkdownInline(text) {
  const codeTokens = [];
  const linkTokens = [];
  const tokenPrefix = '\u0000CODE';
  const linkTokenPrefix = '\u0000LINK';
  let source = String(text || '').replace(/`([^`\n]+)`/g, (_, code) => {
    const token = `${tokenPrefix}${codeTokens.length}\u0000`;
    codeTokens.push(`<code>${escHtml(code)}</code>`);
    return token;
  });

  source = escHtml(source);
  source = source.replace(/\[([^\]\n]+)\]\(([^)\s]+)\)/g, (match, label, url) => {
    const safeUrl = sanitizeMarkdownUrl(url);
    if (!safeUrl) return label;
    const token = `${linkTokenPrefix}${linkTokens.length}\u0000`;
    linkTokens.push(`<a href="${escAttr(safeUrl)}" target="_blank" rel="noopener noreferrer">${label}</a>`);
    return token;
  });
  source = source.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
  source = source.replace(/__([^_\n]+)__/g, '<strong>$1</strong>');
  source = source.replace(/\*([^*\n]+)\*/g, '<em>$1</em>');
  source = source.replace(/_([^_\n]+)_/g, '<em>$1</em>');
  source = source.replace(/~~([^~\n]+)~~/g, '<del>$1</del>');

  linkTokens.forEach((html, index) => {
    source = source.split(`${linkTokenPrefix}${index}\u0000`).join(html);
  });
  codeTokens.forEach((html, index) => {
    source = source.split(`${tokenPrefix}${index}\u0000`).join(html);
  });
  return source;
}

function splitMarkdownTableRow(line) {
  const trimmed = String(line || '').trim().replace(/^\|/, '').replace(/\|$/, '');
  return trimmed.split('|').map(cell => cell.trim());
}

function isMarkdownTableSeparator(line) {
  const cells = splitMarkdownTableRow(line);
  return cells.length > 1 && cells.every(cell => /^:?-{3,}:?$/.test(cell));
}

function renderMarkdownBlocks(lines, start, end) {
  let html = '';
  let i = start;

  while (i < end) {
    const line = lines[i];
    if (!line.trim()) {
      i++;
      continue;
    }

    const heading = line.match(/^(#{1,6})\s+(.+)$/);
    if (heading) {
      const level = heading[1].length;
      html += `<h${level}>${renderMarkdownInline(heading[2].trim())}</h${level}>`;
      i++;
      continue;
    }

    if (/^\s*([-*_])(?:\s*\1){2,}\s*$/.test(line)) {
      html += '<hr>';
      i++;
      continue;
    }

    if (/^\s*>\s?/.test(line)) {
      const quoteLines = [];
      while (i < end && /^\s*>\s?/.test(lines[i])) {
        quoteLines.push(lines[i].replace(/^\s*>\s?/, ''));
        i++;
      }
      html += `<blockquote>${renderMarkdownBlocks(quoteLines, 0, quoteLines.length)}</blockquote>`;
      continue;
    }

    if (line.includes('|') && i + 1 < end && isMarkdownTableSeparator(lines[i + 1])) {
      const headers = splitMarkdownTableRow(line);
      const aligns = splitMarkdownTableRow(lines[i + 1]).map(cell => {
        if (/^:-+:$/.test(cell)) return 'center';
        if (/^-+:$/.test(cell)) return 'right';
        if (/^:-+$/.test(cell)) return 'left';
        return '';
      });

      i += 2;
      const rows = [];
      while (i < end && lines[i].includes('|') && lines[i].trim()) {
        rows.push(splitMarkdownTableRow(lines[i]));
        i++;
      }

      html += '<div class="ai-table-wrap"><table><thead><tr>';
      headers.forEach((header, index) => {
        const align = aligns[index] ? ` style="text-align:${aligns[index]}"` : '';
        html += `<th${align}>${renderMarkdownInline(header)}</th>`;
      });
      html += '</tr></thead><tbody>';
      rows.forEach(row => {
        html += '<tr>';
        headers.forEach((_, index) => {
          const align = aligns[index] ? ` style="text-align:${aligns[index]}"` : '';
          html += `<td${align}>${renderMarkdownInline(row[index] || '')}</td>`;
        });
        html += '</tr>';
      });
      html += '</tbody></table></div>';
      continue;
    }

    const listMatch = line.match(/^(\s*)([-+*]|\d+\.)\s+(.+)$/);
    if (listMatch) {
      const ordered = /\d+\./.test(listMatch[2]);
      const tag = ordered ? 'ol' : 'ul';
      html += `<${tag}>`;
      while (i < end) {
        const item = lines[i].match(/^(\s*)([-+*]|\d+\.)\s+(.+)$/);
        if (!item || /\d+\./.test(item[2]) !== ordered) break;
        html += `<li>${renderMarkdownInline(item[3].trim())}</li>`;
        i++;
      }
      html += `</${tag}>`;
      continue;
    }

    const paragraph = [];
    while (i < end && lines[i].trim()) {
      if (
        paragraph.length &&
        (/^(#{1,6})\s+/.test(lines[i]) ||
          /^\s*>\s?/.test(lines[i]) ||
          /^(\s*)([-+*]|\d+\.)\s+/.test(lines[i]) ||
          /^\s*([-*_])(?:\s*\1){2,}\s*$/.test(lines[i]))
      ) {
        break;
      }
      paragraph.push(lines[i]);
      i++;
    }
    html += `<p>${paragraph.map(renderMarkdownInline).join('<br>')}</p>`;
  }

  return html;
}

function renderMarkdown(text) {
  const lines = String(text || '').replace(/\r\n?/g, '\n').split('\n');
  let html = '';
  let blockStart = 0;
  let i = 0;

  while (i < lines.length) {
    const fence = lines[i].match(/^```([\w-]*)\s*$/);
    if (!fence) {
      i++;
      continue;
    }

    html += renderMarkdownBlocks(lines, blockStart, i);
    const lang = fence[1] ? ` class="language-${escAttr(fence[1])}"` : '';
    i++;
    const codeLines = [];
    while (i < lines.length && !/^```\s*$/.test(lines[i])) {
      codeLines.push(lines[i]);
      i++;
    }
    if (i < lines.length) i++;
    html += `<pre><code${lang}>${escHtml(codeLines.join('\n'))}</code></pre>`;
    blockStart = i;
  }

  html += renderMarkdownBlocks(lines, blockStart, lines.length);
  return html || '';
}

function getAISummaryHighlightKeywords() {
  const fileId = state.cv.fileId;
  const scale = state.cv.scale || getFinestScale(activeScalesList());
  const period = state.cv.period;
  const session = state.sessions.find(s => s.id === fileId);
  if (!session || !scale || !period || !state.cv.highlightCount) return [];
  return getHighlightKeywords(session, scale, period, state.cv.highlightCount);
}

function renderAISummaryOutput(outputEl, text) {
  if (!outputEl) return;
  const keywords = getAISummaryHighlightKeywords();
  const markdownHtml = renderMarkdown(text);
  outputEl.innerHTML = keywords.length
    ? applyKeywordHighlightToHtml(markdownHtml, keywords, state.cv.highlightDecay)
    : markdownHtml;
}

function getMaxMessageCount(session, scale) {
  if (!session._msgMaxCache) session._msgMaxCache = new Map();
  if (!session._msgMaxCache.has(scale)) {
    let max = 0;
    getGroupedMessages(session, scale).forEach(msgs => {
      if (msgs.length > max) max = msgs.length;
    });
    session._msgMaxCache.set(scale, max);
  }
  return session._msgMaxCache.get(scale);
}

function getPeriodStartDate(key, scale) {
  if (!key) return null;
  if (scale === 'year') return new Date(Number(key), 0, 1);
  if (scale === 'month') {
    const [y, mo] = key.split('-').map(Number);
    return new Date(y, mo - 1, 1);
  }
  if (scale === 'week') {
    const match = key.match(/^(\d{4})-W(\d{2})$/);
    if (!match) return null;
    const year = Number(match[1]);
    const week = Number(match[2]);
    const jan4 = new Date(year, 0, 4);
    const monday = new Date(jan4);
    monday.setDate(jan4.getDate() - ((jan4.getDay() + 6) % 7) + (week - 1) * 7);
    return monday;
  }
  if (scale === 'day') {
    const [y, mo, d] = key.split('-').map(Number);
    return new Date(y, mo - 1, d);
  }
  if (scale === 'hour') {
    const [datePart, hourPart] = key.split(' ');
    const [y, mo, d] = datePart.split('-').map(Number);
    return new Date(y, mo - 1, d, Number(hourPart.replace('时', '')));
  }
  if (scale === 'minute') {
    const [datePart, timePart] = key.split(' ');
    const [y, mo, d] = datePart.split('-').map(Number);
    const [h, mn] = timePart.split(':').map(Number);
    return new Date(y, mo - 1, d, h, mn);
  }
  return null;
}

// ═══════════════════════════════════════════════════════
//  Application State
// ═══════════════════════════════════════════════════════
const DEFAULT_AI_MODELS = [
  'gpt-5.4',
  'glm-4.7阿里云特价',
  'glm-5阿里云特价',
  'MiniMax-M2.5阿里云特价',
  'kimi-k2.5阿里云特价',
  '火山DeepSeek-V3.2特价',
  '火山GLM-4.7特价',
  '火山Kimi-K2.5特价',
  '火山MiniMax-M2.5特价',
  'qwen3-max-2026-01-23阿里云特价',
  'qwen3.5-plus阿里云特价',
  'qwen3.6-plus阿里云特价',
  'Doubao-Seed-2.0-Code特价',
  'Doubao-Seed-2.0-lite特价',
  'Doubao-Seed-2.0-pro特价',
  'Doubao-Seed-Code特价',
];

const state = {
  sessions:  [],
  selected:  new Set(),
  scales:    new Set(),
  activeTab: 'wordcount',
  wc: { fileId: null },
  kw: {
    scale: null,
    fileId: null,
    period: null,
    exactPeriod: false,
    topN: 20,
    minCount: 1,
    comp: { year: null, month: null, week: null, day: null, hour: null, minute: null },
    lazy: { token: 0, observer: null },
  },
  cv: {
    fileId: null,
    scale: null,
    period: null,
    fontSize: 14,
    highlightCount: 4,    // number of keywords to highlight (1-50)
    highlightDecay: 30,   // decay percentage (0-100)
    wheelCommitTimers: { period: null, font: null, highlight: null, decay: null },
    wheelPreview: { period: null, font: null, highlight: null, decay: null },
    lazy: { token: 0, observer: null },
    selectionText: null,  // Selected text for "总结选中"
  },
  ai: {
    baseUrl: 'https://api.openclawcn.net',
    apiKey: '',
    model: DEFAULT_AI_MODELS[0],
    models: [...DEFAULT_AI_MODELS],
    temperature: 0.7,
    customPrompt: '',
    maxTokens: 2048,
    timeout: 60000,
    isStreaming: false,
    streamingText: '',
    summarySource: null,
    streamingStartTime: null,
    timerInterval: null,
    currentContent: null,
  },
};

function selectedSessions() {
  return state.sessions.filter(s => state.selected.has(s.id));
}

function keywordSessions() {
  const sessions = selectedSessions();
  if (!state.kw.fileId) return sessions;
  const focused = sessions.filter(s => s.id === state.kw.fileId);
  return focused.length ? focused : sessions;
}

function activeScalesList() {
  return SCALES.filter(s => state.scales.has(s));
}

function setActiveScale(scale) {
  state.scales.clear();
  if (scale) state.scales.add(scale);
  document.querySelectorAll('input[name=scale]').forEach(cb => {
    cb.checked = cb.value === scale;
  });
}

function getFinestScale(scales = activeScalesList()) {
  let finest = null, finestOrder = -1;
  for (const s of scales) {
    if (SCALE_ORDER[s] > finestOrder) {
      finest = s;
      finestOrder = SCALE_ORDER[s];
    }
  }
  return finest;
}

function clamp(n, min, max) {
  return Math.min(max, Math.max(min, n));
}

function resetKeywordLazyRender() {
  state.kw.lazy.token++;
  if (state.kw.lazy.observer) {
    state.kw.lazy.observer.disconnect();
    state.kw.lazy.observer = null;
  }
}

function resetContentLazyRender() {
  state.cv.lazy.token++;
  if (state.cv.lazy.observer) {
    state.cv.lazy.observer.disconnect();
    state.cv.lazy.observer = null;
  }
}

function getActiveKwScale() {
  if (state.kw.scale) return state.kw.scale;
  return getFinestScale();
}

function parsePeriodKey(key, scale) {
  const c = { year: null, month: null, week: null, day: null, hour: null, minute: null };
  if (!key) return c;
  switch (scale) {
    case 'year':   c.year = key; break;
    case 'month':  { const p = key.split('-'); c.year = p[0]; c.month = p[1]; break; }
    case 'week':   { c.year = key.split('-')[0]; c.week = key; break; }
    case 'day':    { const p = key.split('-'); c.year = p[0]; c.month = p[1]; c.day = p[2]; break; }
    case 'hour':   {
      const [date, hPart] = key.split(' ');
      const [y, mo, d] = date.split('-');
      c.year = y; c.month = mo; c.day = d; c.hour = hPart.replace('时', '');
      break;
    }
    case 'minute': {
      const [date2, tPart] = key.split(' ');
      const [y, mo, d] = date2.split('-');
      const [h, mn] = tPart.split(':');
      c.year = y; c.month = mo; c.day = d; c.hour = h; c.minute = mn;
      break;
    }
  }
  return c;
}

// ═══════════════════════════════════════════════════════
//  DOM Helpers
// ═══════════════════════════════════════════════════════
const $ = id => document.getElementById(id);

function setSelectOptions(sel, options, currentVal) {
  const prev = currentVal ?? sel.value;
  sel.innerHTML = '';
  for (const { value, label } of options) {
    const opt = document.createElement('option');
    opt.value = value;
    opt.textContent = label;
    sel.appendChild(opt);
  }
  if (prev && [...sel.options].some(o => o.value === prev)) sel.value = prev;
  else if (sel.options.length) sel.value = sel.options[0].value;
}

function showToast(msg, type = 'success') {
  const div = document.createElement('div');
  div.className = `toast ${type}`;
  div.textContent = msg;
  $('toast-container').appendChild(div);
  setTimeout(() => div.remove(), 3000);
}

function showLoading(text = '正在加载…') {
  $('loading-text').textContent = text;
  $('loading-overlay').hidden = false;
}
function hideLoading() {
  $('loading-overlay').hidden = true;
}

function copyTextToClipboard(text) {
  if (navigator.clipboard?.writeText) {
    return navigator.clipboard.writeText(text);
  }

  return new Promise((resolve, reject) => {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.left = '-9999px';
    document.body.appendChild(ta);
    ta.select();
    try {
      document.execCommand('copy') ? resolve() : reject(new Error('复制失败'));
    } catch (err) {
      reject(err);
    } finally {
      ta.remove();
    }
  });
}

function scrollPaneToTop(tab) {
  const paneBodyMap = {
    wordcount: 'wc-body',
    keywords: 'kw-body',
    content: 'cv-body',
    aisummary: 'ai-body',
  };
  const paneBody = $(paneBodyMap[tab]);
  if (paneBody) paneBody.scrollTop = 0;
  window.scrollTo(0, 0);
}

function activateTab(tab) {
  document.querySelectorAll('.tab-btn').forEach(b => b.classList.toggle('active', b.dataset.tab === tab));
  document.querySelectorAll('.tab-pane').forEach(p => p.classList.toggle('active', p.id === `tab-${tab}`));
  state.activeTab = tab;
}

// ═══════════════════════════════════════════════════════
//  File List Rendering
// ═══════════════════════════════════════════════════════
function renderFileList() {
  const list = $('file-list');
  list.innerHTML = '';

  for (const s of state.sessions) {
    const isChecked = state.selected.has(s.id);
    const item = document.createElement('div');
    item.className = 'file-item';
    item.dataset.id = s.id;

    const meta = [s.nickname, s.wxid, s.remark].filter(Boolean).join(' / ') || '—';
    const msgCount = s.messages.length.toLocaleString('zh-CN');
    item.innerHTML = `
      <input type="checkbox" ${isChecked ? 'checked' : ''}>
      <div class="file-info">
        <div class="file-name" title="${escHtml(s.filename)}">${escHtml(s.filename)}</div>
        <div class="file-meta" title="${escHtml(meta)}">${escHtml(meta)} · ${msgCount} 条</div>
      </div>
      <span class="file-status ok">已加载</span>
    `;
    item.querySelector('input').addEventListener('change', e => {
      e.stopPropagation();
      toggleFileSelection(s.id, e.target.checked);
    });
    item.addEventListener('click', e => {
      if (e.target.tagName === 'INPUT') return;
      const cb = item.querySelector('input');
      cb.checked = !cb.checked;
      toggleFileSelection(s.id, cb.checked);
    });
    list.appendChild(item);
  }

  // Update "select all" checkbox
  const allCb = $('all-files-cb');
  const n = state.sessions.length;
  allCb.checked = n > 0 && state.selected.size === n;
  allCb.indeterminate = state.selected.size > 0 && state.selected.size < n;

  $('file-count-badge').textContent = `${n} 个文件`;

  // Show/hide panels
  const hasSessions = n > 0;
  $('dropzone').hidden = hasSessions;
  $('file-panel').hidden = !hasSessions;
}

function toggleFileSelection(id, checked) {
  if (checked) state.selected.add(id);
  else         state.selected.delete(id);

  // Sync header checkbox
  const allCb = $('all-files-cb');
  const n = state.sessions.length;
  allCb.checked = n > 0 && state.selected.size === n;
  allCb.indeterminate = state.selected.size > 0 && state.selected.size < n;

  // If only one file selected, auto-select it in wc-file dropdown
  if (state.selected.size === 1) {
    const singleId = [...state.selected][0];
    state.wc.fileId = singleId;
  }

  updateAllSelectors();
  renderAnalysis();
}

function escHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function escAttr(str) {
  return escHtml(str).replace(/'/g, '&#39;');
}

// ═══════════════════════════════════════════════════════
//  Selectors Update
// ═══════════════════════════════════════════════════════
function updateAllSelectors() {
  const files = selectedSessions();
  const fileOpts = files.map(s => ({
    value: s.id,
    label: s.nickname ? `${s.nickname} (${s.filename})` : s.filename,
  }));
  const contentFileOpts = files.map(s => ({
    value: s.id,
    label: getContentFileLabel(s),
  }));

  // Message count file
  if (!fileOpts.length) {
    $('wc-file').innerHTML = '<option value="">无</option>';
    state.wc.fileId = null;
  } else {
    setSelectOptions($('wc-file'), [{ value: 'all', label: '全选' }, ...fileOpts], state.wc.fileId || 'all');
    state.wc.fileId = $('wc-file').value || 'all';
  }

  // Keywords: composite dropdowns + period
  updateKwCompositeDropdowns();

  // Content file
  if (!contentFileOpts.length) {
    $('cv-file').innerHTML = '<option value="">无</option>';
    state.cv.fileId = null;
  }
  else {
    setSelectOptions($('cv-file'), contentFileOpts, state.cv.fileId);
    state.cv.fileId = $('cv-file').value || null;
  }
  updateCvPeriods();
}

function updateKwPeriods() {
  const scale = getActiveKwScale();
  const sessions = keywordSessions();
  if (!scale || !sessions.length) {
    $('kw-period').innerHTML = '<option value="">—</option>';
    state.kw.period = null;
    return;
  }
  const keySet = new Set();
  sessions.forEach(s => getGroupedMessages(s, scale).forEach((_, k) => keySet.add(k)));
  const keys = [...keySet].sort();
  const opts = keys.map(k => ({ value: k, label: k }));
  setSelectOptions($('kw-period'), opts, state.kw.period);
  state.kw.period = $('kw-period').value || null;
}

function updateKwCompositeDropdowns(skipPeriodSync = false) {
  const scale = getActiveKwScale();
  const sessions = keywordSessions();
  const order = scale != null ? SCALE_ORDER[scale] : -1;

  $('kw-year-lbl').hidden   = order < 0;
  $('kw-month-lbl').hidden  = order < SCALE_ORDER['month'];
  $('kw-week-lbl').hidden   = scale !== 'week';
  $('kw-day-lbl').hidden    = order < SCALE_ORDER['day'] || scale === 'week';
  $('kw-hour-lbl').hidden   = order < SCALE_ORDER['hour'];
  $('kw-minute-lbl').hidden = scale !== 'minute';

  updateKwPeriods();

  if (order < 0 || !sessions.length) return;

  const allMsgs = sessions.flatMap(s => s.messages);

  // Year
  const years = [...new Set(
    allMsgs.map(m => m.time?.getFullYear()).filter(y => y != null)
  )].sort((a, b) => a - b);
  setSelectOptions($('kw-year'), years.map(y => ({ value: String(y), label: String(y) })), state.kw.comp.year);
  state.kw.comp.year = $('kw-year').value || null;

  const selYear = state.kw.comp.year ? parseInt(state.kw.comp.year) : null;
  const yearMsgs = selYear != null ? allMsgs.filter(m => m.time?.getFullYear() === selYear) : allMsgs;

  // Month
  if (order >= SCALE_ORDER['month']) {
    const months = [...new Set(
      yearMsgs.map(m => m.time ? pad2(m.time.getMonth() + 1) : null).filter(Boolean)
    )].sort();
    setSelectOptions($('kw-month'), months.map(m => ({ value: m, label: m + '月' })), state.kw.comp.month);
    state.kw.comp.month = $('kw-month').value || null;
  }

  const selMonth = state.kw.comp.month;
  const monthMsgs = (order >= SCALE_ORDER['month'] && selMonth)
    ? yearMsgs.filter(m => m.time && pad2(m.time.getMonth() + 1) === selMonth)
    : yearMsgs;

  // Week (only for week scale)
  if (scale === 'week') {
    const weeks = [...new Set(
      monthMsgs.map(m => getTimeKey(m.time, 'week')).filter(Boolean)
    )].sort();
    setSelectOptions($('kw-week'), weeks.map(w => ({ value: w, label: w })), state.kw.comp.week);
    state.kw.comp.week = $('kw-week').value || null;
  }

  // Day
  if (order >= SCALE_ORDER['day'] && scale !== 'week') {
    const days = [...new Set(
      monthMsgs.map(m => m.time ? pad2(m.time.getDate()) : null).filter(Boolean)
    )].sort();
    setSelectOptions($('kw-day'), days.map(d => ({ value: d, label: d + '日' })), state.kw.comp.day);
    state.kw.comp.day = $('kw-day').value || null;
  }

  const selDay = state.kw.comp.day;
  const dayMsgs = (order >= SCALE_ORDER['day'] && selDay && scale !== 'week')
    ? monthMsgs.filter(m => m.time && pad2(m.time.getDate()) === selDay)
    : monthMsgs;

  // Hour
  if (order >= SCALE_ORDER['hour']) {
    const hours = [...new Set(
      dayMsgs.map(m => m.time ? pad2(m.time.getHours()) : null).filter(Boolean)
    )].sort();
    setSelectOptions($('kw-hour'), hours.map(h => ({ value: h, label: h + '时' })), state.kw.comp.hour);
    state.kw.comp.hour = $('kw-hour').value || null;
  }

  const selHour = state.kw.comp.hour;
  const hourMsgs = (order >= SCALE_ORDER['hour'] && selHour)
    ? dayMsgs.filter(m => m.time && pad2(m.time.getHours()) === selHour)
    : dayMsgs;

  // Minute
  if (scale === 'minute') {
    const minutes = [...new Set(
      hourMsgs.map(m => m.time ? pad2(m.time.getMinutes()) : null).filter(Boolean)
    )].sort();
    setSelectOptions($('kw-minute'), minutes.map(m => ({ value: m, label: m + '分' })), state.kw.comp.minute);
    state.kw.comp.minute = $('kw-minute').value || null;
  }

  if (!skipPeriodSync) syncKwPeriodFromComposite(scale);
}

function syncKwPeriodFromComposite(scale) {
  const { year, month, week, day, hour, minute } = state.kw.comp;
  let target = null;
  switch (scale) {
    case 'year':   target = year; break;
    case 'month':  target = (year && month)  ? `${year}-${month}` : null; break;
    case 'week':   target = week || null; break;
    case 'day':    target = (year && month && day)  ? `${year}-${month}-${day}` : null; break;
    case 'hour':   target = (year && month && day && hour)  ? `${year}-${month}-${day} ${hour}时` : null; break;
    case 'minute': target = (year && month && day && hour && minute) ? `${year}-${month}-${day} ${hour}:${minute}` : null; break;
  }
  if (target && [...$('kw-period').options].some(o => o.value === target)) {
    $('kw-period').value = target;
    state.kw.period = target;
  }
}

function updateCvPeriods() {
  const { fileId } = state.cv;
  const session = state.sessions.find(s => s.id === fileId);
  const scale = state.cv.scale || getFinestScale(activeScalesList());

  if (!session || !scale) {
    $('cv-period').innerHTML = '<option value="">—</option>';
    state.cv.period = null;
    return;
  }

  state.cv.scale = scale;
  const keys = [...getGroupedMessages(session, scale).keys()].sort();
  const opts = keys.map(k => ({ value: k, label: k }));
  setSelectOptions($('cv-period'), opts, state.cv.period);
  state.cv.period = $('cv-period').value || null;
}

// ═══════════════════════════════════════════════════════
//  Analysis Rendering
// ═══════════════════════════════════════════════════════
function getCvPeriodKeys(fileId = state.cv.fileId, scale = state.cv.scale || getFinestScale(activeScalesList())) {
  const session = state.sessions.find(s => s.id === fileId);
  if (!session || !scale) return [];
  return [...getGroupedMessages(session, scale).keys()].sort();
}

function applyContentFontSize(target = $('cv-body')) {
  if (!target) return;
  const base = clamp(Number(state.cv.fontSize) || 14, 10, 22);
  target.style.setProperty('--cv-font-size', `${base}px`);
  target.style.setProperty('--cv-time-font-size', `${Math.max(10, base - 1)}px`);
}

function navigateContentPeriodBy(step) {
  const keys = getCvPeriodKeys();
  if (!keys.length || !state.cv.period) return;
  const currentIndex = keys.indexOf(state.cv.period);
  if (currentIndex < 0) return;
  const nextIndex = clamp(currentIndex + step, 0, keys.length - 1);
  if (nextIndex === currentIndex) return;
  state.cv.period = keys[nextIndex];
  $('cv-period').value = state.cv.period;
  renderContent();
  scrollPaneToTop('content');
}

const WHEEL_COMMIT_DELAY = 500;

function wheelZonesFor(key) {
  return [...document.querySelectorAll(`[data-wheel-zone="${key}"]`)];
}

function formatWheelZoneValue(key, value) {
  if (key === 'decay') return `${value}%`;
  if (key === 'font') return `${value}px`;
  return String(value);
}

function showWheelZoneValue(key, value) {
  const display = formatWheelZoneValue(key, value);
  for (const zone of wheelZonesFor(key)) {
    const label = zone.querySelector('.zone-label');
    if (!label) continue;
    if (!label.dataset.original) label.dataset.original = label.textContent;
    label.textContent = display;
    label.classList.add('zone-value');
  }
}

function hideWheelZoneValue(key) {
  for (const zone of wheelZonesFor(key)) {
    const label = zone.querySelector('.zone-label');
    if (!label) continue;
    label.textContent = label.dataset.original || label.textContent;
    label.classList.remove('zone-value');
  }
}

function scheduleWheelCommit(key, commit) {
  if (state.cv.wheelCommitTimers[key]) clearTimeout(state.cv.wheelCommitTimers[key]);
  state.cv.wheelCommitTimers[key] = setTimeout(() => {
    commit();
    state.cv.wheelPreview[key] = null;
    state.cv.wheelCommitTimers[key] = null;
    requestAnimationFrame(() => hideWheelZoneValue(key));
  }, WHEEL_COMMIT_DELAY);
}

function setupContentWheelZones(root = document) {
  if (!root) return;

  const bindWheel = (node, key, handler) => {
    if (node.dataset.wheelBound === '1') return;
    node.dataset.wheelBound = '1';
    node.addEventListener('wheel', e => {
      e.preventDefault();
      if (e.deltaY === 0) return;
      handler(e.deltaY > 0 ? 1 : -1);
    }, { passive: false });
  };

  root.querySelectorAll('[data-wheel-zone="period"]').forEach(periodZone => {
    bindWheel(periodZone, 'period', delta => {
      const keys = getCvPeriodKeys();
      const current = state.cv.wheelPreview.period || state.cv.period;
      const currentIndex = keys.indexOf(current);
      if (!keys.length || currentIndex < 0) {
        showWheelZoneValue('period', state.cv.period || '');
        scheduleWheelCommit('period', () => {});
        return;
      }
      const nextIndex = clamp(currentIndex + delta, 0, keys.length - 1);
      const next = keys[nextIndex];
      state.cv.wheelPreview.period = next;
      showWheelZoneValue('period', next);
      scheduleWheelCommit('period', () => {
        if (next === state.cv.period) return;
        state.cv.period = next;
        $('cv-period').value = state.cv.period;
        renderContent();
        scrollPaneToTop('content');
      });
    });
  });

  root.querySelectorAll('[data-wheel-zone="highlight"]').forEach(highlightZone => {
    bindWheel(highlightZone, 'highlight', delta => {
      const base = state.cv.wheelPreview.highlight ?? state.cv.highlightCount;
      const next = clamp(base + (delta > 0 ? 1 : -1), 0, 50);
      state.cv.wheelPreview.highlight = next;
      state.cv.highlightCount = next;
      $('kw-highlight').value = String(next);
      showWheelZoneValue('highlight', next);
      scheduleWheelCommit('highlight', () => {
        renderContent();
        refreshAISummaryHighlight();
      });
    });
  });

  root.querySelectorAll('[data-wheel-zone="decay"]').forEach(decayZone => {
    bindWheel(decayZone, 'decay', delta => {
      const step = 10;
      const base = state.cv.wheelPreview.decay ?? state.cv.highlightDecay;
      const next = clamp(base + (delta > 0 ? step : -step), 0, 100);
      state.cv.wheelPreview.decay = next;
      state.cv.highlightDecay = next;
      $('kw-decay').value = String(next);
      showWheelZoneValue('decay', next);
      scheduleWheelCommit('decay', () => {
        renderContent();
        refreshAISummaryHighlight();
      });
    });
  });

  root.querySelectorAll('[data-wheel-zone="font"]').forEach(fontZone => {
    bindWheel(fontZone, 'font', delta => {
      const base = state.cv.wheelPreview.font ?? state.cv.fontSize;
      const next = clamp(base + (delta < 0 ? 1 : -1), 10, 22);
      state.cv.wheelPreview.font = next;
      state.cv.fontSize = next;
      showWheelZoneValue('font', next);
      scheduleWheelCommit('font', () => {
        applyContentFontSize();
        applyAISummaryFontSize();
      });
    });
  });
}

function renderAnalysis() {
  switch (state.activeTab) {
    case 'wordcount': renderWordCount(); break;
    case 'keywords':  renderKeywords();  break;
    case 'content':   renderContent();   break;
    case 'aisummary': renderAISummary(); break;
  }
}

// ─── Message Count ────────────────────────────────────
function renderWordCount() {
  const body    = $('wc-body');
  const sessions = selectedSessions();
  const scales = activeScalesList();
  const baseScale = getFinestScale(scales);
  const fileId = state.wc.fileId || 'all';

  if (!sessions.length || !baseScale) {
    body.innerHTML = '<div class="empty-hint">请先导入并选择文件，且至少选择一个时间尺度</div>';
    return;
  }

  const selectedFile = fileId === 'all' ? null : sessions.find(s => s.id === fileId);
  if (fileId !== 'all' && !selectedFile) {
    body.innerHTML = '<div class="empty-hint">请重新选择聊天记录文件</div>';
    return;
  }

  const rows = [];
  const columns = [];

  if (selectedFile) {
    const baseGroups = getGroupedMessages(selectedFile, baseScale);
    const keys = [...baseGroups.keys()].sort();
    const max = getMaxMessageCount(selectedFile, baseScale);
    let html = `<div class="mc-summary">统计口径：消息条数 · ${SCALE_LABELS[baseScale]}尺度 · ${escHtml(selectedFile.nickname || selectedFile.filename)} 单文件归一化</div>`;
    html += '<div class="mc-single-heatmap">';
    for (const key of keys) {
      const count = baseGroups.get(key)?.length || 0;
      const alpha = count && max ? Math.min(0.9, 0.12 + (count / max) * 0.78) : 0;
      const hotClass = alpha > 0.55 ? ' is-hot' : '';
      html += `<button type="button" class="mc-period-cell${hotClass}" style="--heat-alpha:${alpha.toFixed(3)}" data-fileid="${escHtml(selectedFile.id)}" data-scale="${escHtml(baseScale)}" data-period="${escHtml(key)}" title="${escHtml(SCALE_LABELS[baseScale])} · ${escHtml(key)} · ${fmtNum(count)} 条"><span class="mc-period-label">${escHtml(key)}</span><span class="mc-period-count">${count ? fmtNum(count) : '—'}</span></button>`;
    }
    html += '</div>';
    body.innerHTML = html;

    body.querySelector('.mc-single-heatmap').addEventListener('click', e => {
      const cell = e.target.closest('.mc-period-cell');
      if (!cell || !cell.dataset.period) return;
      navigateToKeywords(cell.dataset.fileid, cell.dataset.scale, cell.dataset.period);
    });
    return;
  } else {
    const periodSet = new Set();
    for (const session of sessions) {
      getGroupedMessages(session, baseScale).forEach((_, k) => periodSet.add(k));
      columns.push({
        id: session.id,
        label: session.nickname || session.filename,
        scale: baseScale,
        session,
        max: getMaxMessageCount(session, baseScale),
      });
    }
    [...periodSet].sort().forEach(key => rows.push({ label: key, key, startDate: getPeriodStartDate(key, baseScale) }));
  }

  if (!rows.length || !columns.length) {
    body.innerHTML = '<div class="empty-hint">所选文件在该尺度下无有效时间数据</div>';
    return;
  }

  const gridColumns = `minmax(132px, 180px) repeat(${columns.length}, minmax(96px, 1fr))`;
  let html = `<div class="mc-summary">统计口径：消息条数 · ${selectedFile ? '单文件多尺度' : `${SCALE_LABELS[baseScale]}尺度跨文件`} · 每个聊天记录文件单独归一化</div>`;
  html += `<div class="mc-heatmap" style="grid-template-columns:${gridColumns}">`;
  html += '<div class="mc-head mc-time-head">时间</div>';
  for (const col of columns) {
    html += `<div class="mc-head" title="${escHtml(col.session.filename)}">${escHtml(col.label)}</div>`;
  }

  for (const row of rows) {
    html += `<div class="mc-time">${escHtml(row.label)}</div>`;
    for (const col of columns) {
      const period = selectedFile && col.scale !== baseScale && row.startDate
        ? getTimeKey(row.startDate, col.scale)
        : row.key;
      const groups = getGroupedMessages(col.session, col.scale);
      const count = period ? (groups.get(period)?.length || 0) : 0;
      const alpha = count && col.max ? Math.min(0.9, 0.12 + (count / col.max) * 0.78) : 0;
      const hotClass = alpha > 0.55 ? ' is-hot' : '';
      html += `<button type="button" class="mc-cell${hotClass}" style="--heat-alpha:${alpha.toFixed(3)}" data-fileid="${escHtml(col.session.id)}" data-scale="${escHtml(col.scale)}" data-period="${escHtml(period || '')}" title="${escHtml(col.label)} · ${escHtml(period || row.label)} · ${fmtNum(count)} 条">${count ? fmtNum(count) : '—'}</button>`;
    }
  }

  html += '</div>';
  body.innerHTML = html;

  body.querySelector('.mc-heatmap').addEventListener('click', e => {
    const cell = e.target.closest('.mc-cell');
    if (!cell || !cell.dataset.period) return;
    navigateToKeywords(cell.dataset.fileid, cell.dataset.scale, cell.dataset.period);
  });
}

// ─── Keywords ─────────────────────────────────────────
function buildKeywordCard(entry, topN, minCount) {
  const { period, session, msgs, scale } = entry;
  const kws = getCachedKeywords(session, scale, period, msgs, topN, minCount);
  const label = escHtml(session.nickname || session.filename);

  let html = `<div class="kw-card kw-card-clickable" data-period="${escHtml(period)}" data-fileid="${escHtml(session.id)}" data-scale="${escHtml(scale)}">`;
  html += `<div class="kw-card-header"><span title="${escHtml(session.nickname ? session.nickname + ' · ' + session.filename : session.filename)}">${label} <small>(${msgs.length} 条)</small></span><span class="kw-card-time">${escHtml(period)}</span></div>`;
  html += '<div class="kw-list">';
  if (!kws.length) {
    html += '<span class="kw-empty">无关键词数据（可能无文本消息）</span>';
  } else {
    for (const { word, count } of kws) {
      html += `<span class="kw-chip">${escHtml(word)}<span class="kw-cnt">${count}</span></span>`;
    }
  }
  html += '</div></div>';
  return html;
}

function appendKeywordBatch(grid, entries, start, topN, minCount) {
  const end = Math.min(start + KW_LAZY_BATCH_SIZE, entries.length);
  let html = '';
  for (let i = start; i < end; i++) {
    html += buildKeywordCard(entries[i], topN, minCount);
  }
  grid.insertAdjacentHTML('beforeend', html);
  return end;
}

function flashFirstKeywordCard(grid) {
  const firstCard = grid.querySelector('.kw-card');
  if (!firstCard) return;
  firstCard.classList.add('kw-card-first-hint');
  firstCard.addEventListener('animationend', () => {
    firstCard.classList.remove('kw-card-first-hint');
  }, { once: true });
}

function scheduleIdleWork(fn) {
  if ('requestIdleCallback' in window) {
    window.requestIdleCallback(fn, { timeout: 300 });
  } else {
    setTimeout(fn, 0);
  }
}

function setupKeywordLazyLoading(grid, sentinel, entries, nextIndex, topN, minCount, token) {
  if (nextIndex >= entries.length) {
    sentinel.hidden = true;
    return;
  }

  const shouldKeepLoading = () => {
    const rect = sentinel.getBoundingClientRect();
    return rect.top <= window.innerHeight + 320;
  };

  let isLoading = false;
  const loadMore = () => {
    if (token !== state.kw.lazy.token || isLoading) return;
    isLoading = true;
    scheduleIdleWork(() => {
      if (token !== state.kw.lazy.token) return;
      nextIndex = appendKeywordBatch(grid, entries, nextIndex, topN, minCount);
      sentinel.hidden = nextIndex >= entries.length;
      isLoading = false;
      if (!sentinel.hidden && shouldKeepLoading()) loadMore();
    });
  };

  if ('IntersectionObserver' in window) {
    state.kw.lazy.observer = new IntersectionObserver(items => {
      if (items.some(item => item.isIntersecting)) loadMore();
    }, { rootMargin: '320px' });
    state.kw.lazy.observer.observe(sentinel);
  } else {
    sentinel.addEventListener('click', loadMore);
  }
}

function renderKeywords() {
  resetKeywordLazyRender();
  const body     = $('kw-body');
  const scale    = getActiveKwScale();
  const period   = state.kw.period;
  const topN     = state.kw.topN;
  const minCount = state.kw.minCount;
  const sessions = keywordSessions();
  const token    = state.kw.lazy.token;

  if (!scale || !sessions.length) {
    body.innerHTML = '<div class="empty-hint">请先导入文件并选择时间尺度</div>';
    return;
  }

  const periodSet = new Set();
  const sessionGroups = sessions.map(session => {
    const groups = getGroupedMessages(session, scale);
    groups.forEach((_, k) => periodSet.add(k));
    return { session, groups };
  });
  const allPeriods = [...periodSet].sort();

  if (!allPeriods.length) {
    body.innerHTML = '<div class="empty-hint">所选文件在该尺度下无有效时间数据</div>';
    return;
  }

  const hasSelectedPeriod = period && allPeriods.includes(period);
  const periodsToRender = allPeriods.slice(hasSelectedPeriod ? allPeriods.indexOf(period) : 0);

  const entries = [];
  for (const p of periodsToRender) {
    for (const { session, groups } of sessionGroups) {
      const msgs   = groups.get(p) || [];
      if (!msgs.length) continue;
      entries.push({ period: p, session, msgs, scale });
    }
  }

  if (!entries.length) {
    body.innerHTML = '<div class="empty-hint">所选时间段内无消息数据</div>';
    return;
  }

  body.innerHTML = '<div class="kw-grid"></div><div class="kw-lazy-sentinel">继续加载...</div>';

  const grid = body.querySelector('.kw-grid');
  const sentinel = body.querySelector('.kw-lazy-sentinel');
  let nextIndex = appendKeywordBatch(grid, entries, 0, topN, minCount);
  flashFirstKeywordCard(grid);

  grid.addEventListener('click', e => {
    const card = e.target.closest('.kw-card-clickable');
    if (card) {
      navigateToContent(card.dataset.fileid, card.dataset.scale, card.dataset.period);
    }
  });

  setupKeywordLazyLoading(grid, sentinel, entries, nextIndex, topN, minCount, token);
}

function navigateToKeywords(fileId, scale, period) {
  state.kw.fileId = fileId || null;
  state.kw.scale  = scale;
  state.kw.period = period;
  state.kw.exactPeriod = false;
  Object.assign(state.kw.comp, parsePeriodKey(period, scale));

  activateTab('keywords');
  updateKwCompositeDropdowns(true);
  renderKeywords();
  scrollPaneToTop('keywords');
}

function navigateToContent(fileId, scale, period) {
  state.cv.fileId  = fileId;
  state.cv.scale   = scale;
  state.cv.period  = period;

  const cvFile = $('cv-file');
  if ([...cvFile.options].some(o => o.value === fileId)) cvFile.value = fileId;
  updateCvPeriods();
  const cvPeriod = $('cv-period');
  if ([...cvPeriod.options].some(o => o.value === period)) cvPeriod.value = period;
  state.cv.period = $('cv-period').value || period;

  activateTab('content');
  renderContent();
  scrollPaneToTop('content');
}

// ─── Content ──────────────────────────────────────────
function buildMessageRow(m, keywords = [], decayPercent = 30) {
  const timeStr = m.time ? `${pad2(m.time.getHours())}:${pad2(m.time.getMinutes())}` : '';
  const sender  = m.senderRemark || m.senderNickname || m.senderWxid || '?';
  const display = getMsgDisplay(m);
  const isText  = isTextMsg(m.msgType);
  const contentHtml = isText && keywords.length
    ? applyKeywordHighlight(display, keywords, decayPercent)
    : escHtml(display);
  return `<div class="msg-row">
    <span class="msg-time">${escHtml(timeStr)}</span>
    <span class="msg-sender" title="${escHtml(sender)}">${escHtml(sender)}</span>
    <span class="msg-content${isText ? '' : ' non-text'}">${contentHtml}</span>
    <span class="msg-time msg-time-ghost" aria-hidden="true">${escHtml(timeStr || '00:00')}</span>
  </div>`;
}

function appendContentBatch(container, msgs, start, keywords = [], decayPercent = 30) {
  const end = Math.min(start + CONTENT_LAZY_BATCH_SIZE, msgs.length);
  let html = '';
  let currentDay = null;
  for (let i = start; i < end; i++) {
    const m = msgs[i];
    const day = m.time ? getTimeKey(m.time, 'day') : '未知日期';
    if (day !== currentDay) {
      if (currentDay !== null) html += '</div>';
      html += `<div class="msg-group"><div class="msg-group-date">${escHtml(day)}</div>`;
      currentDay = day;
    }
    html += buildMessageRow(m, keywords, decayPercent);
  }
  if (currentDay !== null) html += '</div>';
  container.insertAdjacentHTML('beforeend', html);
  return end;
}

function setupContentLazyLoading(container, sentinel, msgs, nextIndex, token, keywords = [], decayPercent = 30) {
  if (nextIndex >= msgs.length) {
    sentinel.hidden = true;
    return;
  }

  const shouldKeepLoading = () => {
    const rect = sentinel.getBoundingClientRect();
    return rect.top <= window.innerHeight + 320;
  };

  let isLoading = false;
  const loadMore = () => {
    if (token !== state.cv.lazy.token || isLoading) return;
    isLoading = true;
    scheduleIdleWork(() => {
      if (token !== state.cv.lazy.token) return;
      nextIndex = appendContentBatch(container, msgs, nextIndex, keywords, decayPercent);
      sentinel.hidden = nextIndex >= msgs.length;
      isLoading = false;
      if (!sentinel.hidden && shouldKeepLoading()) loadMore();
    });
  };

  if ('IntersectionObserver' in window) {
    state.cv.lazy.observer = new IntersectionObserver(items => {
      if (items.some(item => item.isIntersecting)) loadMore();
    }, { rootMargin: '320px' });
    state.cv.lazy.observer.observe(sentinel);
  } else {
    sentinel.addEventListener('click', loadMore);
  }
}

function renderContent() {
  resetContentLazyRender();
  const body    = $('cv-body');
  const stats   = $('cv-stats');
  const fileId = state.cv.fileId;
  const scale = state.cv.scale || getFinestScale(activeScalesList());
  const period = state.cv.period;
  const session = selectedSessions().find(s => s.id === fileId);
  const token   = state.cv.lazy.token;
  const highlightCount = state.cv.highlightCount;
  const highlightDecay = state.cv.highlightDecay;

  if (scale) state.cv.scale = scale;

  if (!session || !scale || !period) {
    body.innerHTML  = '<div class="empty-hint">请先选择文件和时间段</div>';
    stats.innerHTML = '';
    applyContentFontSize(body);
    return;
  }

  const msgs = getSortedMessages(session, scale, period);

  if (!msgs.length) {
    body.innerHTML  = '<div class="empty-hint">该时间段内无消息</div>';
    stats.innerHTML = '';
    applyContentFontSize(body);
    return;
  }

  const keywords = getHighlightKeywords(session, scale, period, highlightCount);
  const totalChars = getCachedCharTotal(session, scale, period, msgs);
  stats.innerHTML = `消息数：<span>${fmtNum(msgs.length)}</span> 条&ensp;|&ensp;字符数：<span>${fmtNum(totalChars)}</span>`;

  body.innerHTML = `
    <div class="msg-lazy-list-wrap">
      <div class="msg-lazy-list"></div>
      <div class="msg-lazy-sentinel">继续加载...</div>
    </div>
  `;
  applyContentFontSize(body);
  setupContentWheelZones();
  const container = body.querySelector('.msg-lazy-list');
  const sentinel = body.querySelector('.msg-lazy-sentinel');
  const nextIndex = appendContentBatch(container, msgs, 0, keywords, highlightDecay);
  setupContentLazyLoading(container, sentinel, msgs, nextIndex, token, keywords, highlightDecay);
}

// ─── Copy Content ─────────────────────────────────────
function copyContent() {
  const fileId = state.cv.fileId;
  const scale = state.cv.scale || getFinestScale(activeScalesList());
  const period = state.cv.period;
  const session = selectedSessions().find(s => s.id === fileId);
  if (!session || !scale || !period) {
    showToast('请先选择文件和时间段', 'error');
    return;
  }

  const msgs = getSortedMessages(session, scale, period);

  const lines = msgs.map(m => {
    const ts     = m.time ? formatDateTime(m.time) : '';
    const sender = m.senderRemark || m.senderNickname || m.senderWxid || '?';
    const disp   = getMsgDisplay(m);
    return `[${ts}] ${sender}: ${disp}`;
  });

  const text = lines.join('\n');
  copyTextToClipboard(text).then(
    () => showToast(`已复制 ${fmtNum(lines.length)} 条消息`, 'success'),
    () => showToast('复制失败，请检查浏览器剪贴板权限', 'error')
  );
}

// ═══════════════════════════════════════════════════════
//  AI Summary
// ═══════════════════════════════════════════════════════
function getDefaultSummaryPrompt() {
  return `请对以下聊天记录内容进行总结分析，包括：
1. 主要话题和讨论内容
2. 参与者的主要观点
3. 情绪和氛围特点
4. 重要事件或时间节点

聊天记录：
{{content}}

请用中文进行总结，简洁明了，突出关键信息。`;
}

function getSummaryCacheKey(fileId, period, mode) {
  return `ai_summary_${fileId}_${period}_${mode}`;
}

function getSummaryCache(fileId, period, mode) {
  const key = getSummaryCacheKey(fileId, period, mode);
  const saved = localStorage.getItem(key);
  if (saved) {
    try {
      const parsed = JSON.parse(saved);
      if (parsed.text && parsed.timestamp) {
        return parsed;
      }
    } catch (e) {
      console.warn('Failed to load summary cache:', e);
    }
  }
  return null;
}

function saveSummaryCache(fileId, period, mode, text) {
  const key = getSummaryCacheKey(fileId, period, mode);
  localStorage.setItem(key, JSON.stringify({
    text,
    timestamp: Date.now(),
    model: state.ai.model,
  }));
}

function clearSummaryCache(fileId, period, mode) {
  const key = getSummaryCacheKey(fileId, period, mode);
  localStorage.removeItem(key);
}

function updateModelDropdown() {
  const sel = $('ai-model');
  const models = state.ai.models?.length ? state.ai.models : [...DEFAULT_AI_MODELS];
  state.ai.models = models;
  if (!models.includes(state.ai.model)) state.ai.model = models[0] || DEFAULT_AI_MODELS[0];
  sel.innerHTML = '';
  for (const m of models) {
    const opt = document.createElement('option');
    opt.value = m;
    opt.textContent = m;
    sel.appendChild(opt);
  }
  if (models.includes(state.ai.model)) {
    sel.value = state.ai.model;
  }
}

function prepareContentForSummary(mode = 'all') {
  const fileId = state.cv.fileId;
  const scale = state.cv.scale || getFinestScale(activeScalesList());
  const period = state.cv.period;
  const session = state.sessions.find(s => s.id === fileId);

  if (!session || !scale || !period) {
    return null;
  }

  if (mode === 'selected') {
    return state.cv.selectionText || null;
  }

  const msgs = getSortedMessages(session, scale, period);

  const lines = msgs.map(m => {
    const ts = m.time ? formatDateTime(m.time) : '';
    const sender = m.senderRemark || m.senderNickname || m.senderWxid || '?';
    const disp = getMsgDisplay(m);
    return `[${ts}] ${sender}: ${disp}`;
  });

  const maxChars = 8000;
  let content = lines.join('\n');
  if (content.length > maxChars) {
    content = content.slice(0, maxChars) + '\n...(内容过长已截断)';
  }

  return content;
}

function applyAISummaryFontSize(target = $('ai-body')) {
  if (!target) return;
  const base = clamp(Number(state.cv.fontSize) || 14, 10, 22);
  target.style.setProperty('--ai-font-size', `${base}px`);
}

function formatElapsedTime(ms) {
  const seconds = Math.floor(ms / 1000);
  if (seconds < 60) return `${seconds}秒`;
  const minutes = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${minutes}分${secs}秒`;
}

function setAISummaryControls({ context = null, info = '', status = '', showCopies = false, showRegenerate = false } = {}) {
  const contextInfo = $('ai-context-info');
  const runInfo = $('ai-run-info');
  const copyBtn = $('ai-copy-summary-btn');
  const copyRenderedBtn = $('ai-copy-rendered-btn');
  const regenerateBtn = $('ai-regenerate-btn');

  if (contextInfo && context !== null) contextInfo.innerHTML = context;
  if (runInfo) {
    runInfo.textContent = info || status || '';
    runInfo.classList.toggle('ai-status-active', status === 'active');
    runInfo.classList.toggle('ai-status-error', status === 'error');
  }
  if (copyBtn) copyBtn.hidden = !showCopies;
  if (copyRenderedBtn) copyRenderedBtn.hidden = !showCopies;
  if (regenerateBtn) regenerateBtn.hidden = !showRegenerate;
}

function stopStreamingTimer() {
  if (state.ai.timerInterval) {
    clearInterval(state.ai.timerInterval);
    state.ai.timerInterval = null;
  }
  state.ai.streamingStartTime = null;
}

async function streamAISummary(content, mode, forceRegenerate = false) {
  if (!content) {
    showToast('没有可总结的内容', 'error');
    return;
  }

  if (!state.ai.apiKey) {
    showToast('请先配置API密钥', 'error');
    $('ai-settings-modal').hidden = false;
    return;
  }

  const fileId = state.cv.fileId;
  const period = state.cv.period;
  state.ai.currentContent = content;

  // Check cache
  const cache = getSummaryCache(fileId, period, mode);
  if (cache && !forceRegenerate) {
    state.ai.streamingText = cache.text;
    state.ai.summarySource = mode;
    renderCachedSummary(cache);
    return;
  }

  state.ai.isStreaming = true;
  state.ai.summarySource = mode;
  state.ai.streamingText = '';
  state.ai.streamingStartTime = Date.now();

  const body = $('ai-body');

  body.innerHTML = '<div class="ai-streaming-output"></div>';
  applyAISummaryFontSize(body);

  const outputEl = body.querySelector('.ai-streaming-output');

  const session = state.sessions.find(s => s.id === fileId);
  const contextHtml = `来源：<span>${mode === 'selected' ? '选中文本' : '全部消息'}</span> · 文件：<span>${escHtml(session?.nickname || session?.filename || '未知')}</span> · 时间段：<span>${escHtml(period || '未知')}</span>`;
  setAISummaryControls({
    context: contextHtml,
    info: '正在连接...',
    status: 'active',
    showCopies: true,
    showRegenerate: false,
  });

  // Start timer
  state.ai.timerInterval = setInterval(() => {
    if (state.ai.streamingStartTime) {
      const elapsed = Date.now() - state.ai.streamingStartTime;
      setAISummaryControls({
        info: firstTokenReceived ? `正在生成... · ${formatElapsedTime(elapsed)}` : `正在连接... · ${formatElapsedTime(elapsed)}`,
        status: 'active',
        showCopies: true,
      });
    }
  }, 500);

  const prompt = (state.ai.customPrompt || getDefaultSummaryPrompt()).replace('{{content}}', content);
  let firstTokenReceived = false;
  let timeoutId = null;

  // Set timeout for first token
  const timeoutMs = state.ai.timeout || 60000;
  timeoutId = setTimeout(() => {
    if (!firstTokenReceived && state.ai.isStreaming) {
      stopStreamingTimer();
      state.ai.isStreaming = false;
      setAISummaryControls({ info: '超时', status: 'error', showCopies: true });
      outputEl.innerHTML = `<span class="ai-error">等待首个响应超时（${timeoutMs / 1000}秒），请检查网络或API状态</span>`;
      showToast('请求超时', 'error');
    }
  }, timeoutMs);

  try {
    const response = await fetch(`${state.ai.baseUrl}/v1/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${state.ai.apiKey}`,
      },
      body: JSON.stringify({
        model: state.ai.model,
        messages: [{ role: 'user', content: prompt }],
        temperature: parseFloat(state.ai.temperature),
        max_tokens: parseInt(state.ai.maxTokens) || 2048,
        stream: true,
      }),
    });

    if (!response.ok) {
      clearTimeout(timeoutId);
      stopStreamingTimer();
      state.ai.isStreaming = false;
      const errorText = await response.text();
      setAISummaryControls({ info: '失败', status: 'error', showCopies: true });
      outputEl.innerHTML = `<span class="ai-error">API错误 ${response.status}: ${escHtml(errorText)}</span>`;
      showToast(`生成失败: API错误 ${response.status}`, 'error');
      return;
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      const chunk = decoder.decode(value, { stream: true });
      const lines = chunk.split('\n');

      for (const line of lines) {
        if (!line.trim() || !line.startsWith('data:')) continue;

        const data = line.slice(5).trim();
        if (data === '[DONE]') continue;

        try {
          const parsed = JSON.parse(data);
          const deltaContent = parsed.choices?.[0]?.delta?.content;
          if (deltaContent) {
            if (!firstTokenReceived) {
              firstTokenReceived = true;
              clearTimeout(timeoutId);
              setAISummaryControls({ info: '正在生成...', status: 'active', showCopies: true });
              outputEl.innerHTML = '';
            }
            state.ai.streamingText += deltaContent;
            renderAISummaryOutput(outputEl, state.ai.streamingText);
          }
        } catch (parseErr) {
          // Skip unparseable lines
        }
      }
    }

    clearTimeout(timeoutId);
    const elapsed = Date.now() - state.ai.streamingStartTime;
    stopStreamingTimer();
    state.ai.isStreaming = false;

    // Save to cache
    if (state.ai.streamingText) {
      saveSummaryCache(fileId, period, mode, state.ai.streamingText);
    }

    // Update display with regenerate option
    renderCachedSummary({
      text: state.ai.streamingText,
      timestamp: Date.now(),
      model: state.ai.model,
    }, elapsed);

    showToast('总结完成', 'success');

  } catch (err) {
    clearTimeout(timeoutId);
    stopStreamingTimer();
    state.ai.isStreaming = false;
    setAISummaryControls({ info: '失败', status: 'error', showCopies: true });
    outputEl.innerHTML = `<span class="ai-error">生成失败: ${escHtml(err.message)}</span>`;
    showToast(`生成失败: ${err.message}`, 'error');
  }
}

function renderCachedSummary(cache, elapsedMs = null) {
  const body = $('ai-body');
  const fileId = state.cv.fileId;
  const period = state.cv.period;
  const mode = state.ai.summarySource;

  const cacheAge = Date.now() - cache.timestamp;
  const cacheAgeText = cacheAge < 60000 ? '刚刚' :
    cacheAge < 3600000 ? `${Math.floor(cacheAge / 60000)}分钟前` :
    `${Math.floor(cacheAge / 3600000)}小时前`;

  const session = state.sessions.find(s => s.id === fileId);
  const contextHtml = `来源：<span>${mode === 'selected' ? '选中文本' : '全部消息'}</span> · 文件：<span>${escHtml(session?.nickname || session?.filename || '未知')}</span> · 时间段：<span>${escHtml(period || '未知')}</span>`;
  const elapsedText = elapsedMs !== null ? ` · 用时 ${formatElapsedTime(elapsedMs)}` : '';
  setAISummaryControls({
    context: contextHtml,
    info: `已缓存 (${cacheAgeText} · ${cache.model || '未知模型'}${elapsedText})`,
    showCopies: true,
    showRegenerate: true,
  });

  body.innerHTML = '<div class="ai-streaming-output"></div>';
  applyAISummaryFontSize(body);

  const outputEl = body.querySelector('.ai-streaming-output');
  renderAISummaryOutput(outputEl, cache.text);
}

function bindAISummaryCopyButton() {
  const btn = $('ai-copy-summary-btn');
  if (!btn) return;
  btn.addEventListener('click', () => {
    const text = state.ai.streamingText || '';
    if (!text.trim()) {
      showToast('暂无可复制的AI总结', 'error');
      return;
    }
    copyTextToClipboard(text).then(
      () => showToast('AI总结已复制', 'success'),
      () => showToast('复制失败，请检查浏览器剪贴板权限', 'error')
    );
  });
}

function bindAISummaryRenderedCopyButton() {
  const btn = $('ai-copy-rendered-btn');
  if (!btn) return;
  btn.addEventListener('click', () => {
    const outputEl = $('ai-body')?.querySelector('.ai-streaming-output');
    if (!outputEl || !outputEl.textContent.trim()) {
      showToast('暂无可复制的渲染内容', 'error');
      return;
    }

    const html = outputEl.innerHTML;
    const text = outputEl.innerText || outputEl.textContent || '';
    if (navigator.clipboard?.write && window.ClipboardItem) {
      const item = new ClipboardItem({
        'text/html': new Blob([html], { type: 'text/html' }),
        'text/plain': new Blob([text], { type: 'text/plain' }),
      });
      navigator.clipboard.write([item]).then(
        () => showToast('渲染内容已复制', 'success'),
        () => copyTextToClipboard(text).then(
          () => showToast('渲染文本已复制', 'success'),
          () => showToast('复制失败，请检查浏览器剪贴板权限', 'error')
        )
      );
      return;
    }

    copyTextToClipboard(text).then(
      () => showToast('渲染文本已复制', 'success'),
      () => showToast('复制失败，请检查浏览器剪贴板权限', 'error')
    );
  });
}

function bindAISummaryRegenerateButton() {
  const btn = $('ai-regenerate-btn');
  if (!btn) return;
  btn.addEventListener('click', () => {
    const fileId = state.cv.fileId;
    const period = state.cv.period;
    const mode = state.ai.summarySource;
    clearSummaryCache(fileId, period, mode);
    streamAISummary(state.ai.currentContent || prepareContentForSummary(mode), mode, true);
  });
}

function navigateToAISummary(mode = 'all') {
  const content = prepareContentForSummary(mode);

  if (!content) {
    showToast('请先选择文件和时间段', 'error');
    return;
  }

  if (mode === 'selected' && !state.cv.selectionText) {
    showToast('请先在正文区选择要总结的文本', 'error');
    return;
  }

  activateTab('aisummary');
  streamAISummary(content, mode);
  scrollPaneToTop('aisummary');
}

function setupContentSelectionTracking() {
  const cvBody = $('cv-body');

  cvBody.addEventListener('mouseup', () => {
    setTimeout(() => {
      const selection = window.getSelection();
      const selectedText = selection.toString().trim();
      state.cv.selectionText = selectedText.length > 0 ? selectedText : null;

      const summarySelectedBtn = $('cv-summary-selected-btn');
      if (summarySelectedBtn) {
        summarySelectedBtn.disabled = !state.cv.selectionText;
      }
    }, 10);
  });
}

function saveAISettings() {
  localStorage.setItem('ai_settings', JSON.stringify({
    baseUrl: state.ai.baseUrl,
    apiKey: state.ai.apiKey,
    model: state.ai.model,
    models: state.ai.models,
    temperature: state.ai.temperature,
    customPrompt: state.ai.customPrompt,
    maxTokens: state.ai.maxTokens,
    timeout: state.ai.timeout,
  }));
}

function loadAISettings() {
  const saved = localStorage.getItem('ai_settings');
  if (saved) {
    try {
      const parsed = JSON.parse(saved);
      Object.assign(state.ai, parsed);
      if (!Array.isArray(state.ai.models) || !state.ai.models.length) {
        state.ai.models = [...DEFAULT_AI_MODELS];
      }
      if (!state.ai.model || !state.ai.models.includes(state.ai.model)) {
        state.ai.model = state.ai.models[0] || DEFAULT_AI_MODELS[0];
      }
    } catch (e) {
      console.warn('Failed to load AI settings:', e);
    }
  }
}

function renderAISummary() {
  const body = $('ai-body');
  if (!state.ai.streamingText && !state.ai.isStreaming) {
    body.innerHTML = '<div class="empty-hint">请从正文内容页点击"总结全文"或"总结选中"</div>';
    setAISummaryControls({
      context: '',
      info: '',
      showCopies: false,
      showRegenerate: false,
    });
  }
  applyAISummaryFontSize(body);
  setupContentWheelZones($('tab-aisummary'));
  refreshAISummaryHighlight();
}

function refreshAISummaryHighlight() {
  if (state.activeTab !== 'aisummary' || !state.ai.streamingText) return;
  const outputEl = $('ai-body')?.querySelector('.ai-streaming-output');
  renderAISummaryOutput(outputEl, state.ai.streamingText);
}

// ═══════════════════════════════════════════════════════
//  File Import
// ═══════════════════════════════════════════════════════
async function handleFiles(files) {
  const newFiles = [...files].filter(f => /\.(xlsx|xls|txt)$/i.test(f.name));
  if (!newFiles.length) { showToast('请选择 .xlsx / .xls / .txt 文件', 'error'); return; }

  showLoading(`正在加载 ${newFiles.length} 个文件…`);
  let loaded = 0;

  try {
    for (let i = 0; i < newFiles.length; i++) {
      const file = newFiles[i];
      // Avoid duplicates
      if (state.sessions.find(s => s.id === file.name)) continue;
      try {
        showLoading(`正在解析 ${i + 1}/${newFiles.length}：${file.name}`);
        const session = await loadSessionFile(file);
        state.sessions.push(session);
        state.selected.add(session.id);
        loaded++;
      } catch (err) {
        showToast(`${file.name} 加载失败: ${err.message}`, 'error');
      }
    }
  } finally {
    hideLoading();
  }

  if (loaded) {
    // If only one file loaded, auto-select it in wc-file dropdown
    if (state.selected.size === 1) {
      state.wc.fileId = [...state.selected][0];
    }
    renderFileList();
    updateAllSelectors();
    renderAnalysis();
    showToast(`已加载 ${loaded} 个文件`);
  }
}

// ═══════════════════════════════════════════════════════
//  Init
// ═══════════════════════════════════════════════════════
function init() {
  hideLoading();

  // ── Default scale: day ─────────────────────────────
  setActiveScale('day');

  // ── Highlight dropdown (0-50) ──────────────────────
  const kwHighlight = $('kw-highlight');
  for (let i = 0; i <= 50; i++) {
    const opt = document.createElement('option');
    opt.value = String(i);
    opt.textContent = String(i);
    kwHighlight.appendChild(opt);
  }
  kwHighlight.value = String(state.cv.highlightCount);

  // ── Decay dropdown (0%, 10%, ..., 100%) ───────────
  const kwDecay = $('kw-decay');
  for (let i = 0; i <= 100; i += 10) {
    const opt = document.createElement('option');
    opt.value = String(i);
    opt.textContent = String(i) + '%';
    kwDecay.appendChild(opt);
  }
  kwDecay.value = String(state.cv.highlightDecay);

  const kwMinCount = $('kw-min-count');
  for (let i = 1; i <= 100; i++) {
    const opt = document.createElement('option');
    opt.value = String(i);
    opt.textContent = String(i);
    kwMinCount.appendChild(opt);
  }
  kwMinCount.value = String(state.kw.minCount);

  // ── Theme select ──────────────────────────────────
  const themeSelect = $('theme-select');
  const saved = localStorage.getItem('theme') || 'light';
  document.documentElement.dataset.theme = saved;
  if ([...themeSelect.options].some(o => o.value === saved)) themeSelect.value = saved;

  themeSelect.addEventListener('change', () => {
    const theme = themeSelect.value;
    document.documentElement.dataset.theme = theme;
    localStorage.setItem('theme', theme);
  });

  // ── Scale checkboxes ──────────────────────────────
  document.querySelectorAll('input[name=scale]').forEach(cb => {
    cb.addEventListener('change', () => {
      setActiveScale(cb.value);
      state.kw.scale = null;
      updateAllSelectors();
      renderAnalysis();
    });
  });

  // ── Tab switching ─────────────────────────────────
  document.querySelectorAll('.tab-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const tab = btn.dataset.tab;
      activateTab(tab);
    });
  });

  // ── File import (drop zone) ───────────────────────
  const dz = $('dropzone');
  dz.addEventListener('dragover',  e => { e.preventDefault(); dz.classList.add('drag-over'); });
  dz.addEventListener('dragleave', () => dz.classList.remove('drag-over'));
  dz.addEventListener('drop', e => {
    e.preventDefault(); e.stopPropagation();
    dz.classList.remove('drag-over');
    handleFiles(e.dataTransfer.files);
  });
  $('browse-btn').addEventListener('click', () => $('file-input').click());
  $('file-input').addEventListener('change', e => { handleFiles(e.target.files); e.target.value = ''; });

  // Whole-page drop target (when file panel is shown)
  document.addEventListener('dragover', e => e.preventDefault());
  document.addEventListener('drop', e => {
    e.preventDefault();
    if (e.dataTransfer.files.length) handleFiles(e.dataTransfer.files);
  });

  // ── Add more files ────────────────────────────────
  $('add-more-btn').addEventListener('click', () => $('file-input-more').click());
  $('file-input-more').addEventListener('change', e => { handleFiles(e.target.files); e.target.value = ''; });

  // ── Select all / clear all ────────────────────────
  $('all-files-cb').addEventListener('change', e => {
    if (e.target.checked) state.sessions.forEach(s => state.selected.add(s.id));
    else                  state.selected.clear();
    renderFileList();
    updateAllSelectors();
    renderAnalysis();
  });
  $('clear-all-btn').addEventListener('click', () => {
    if (!state.sessions.length) return;
    if (!confirm('确认清除全部文件？')) return;
    state.sessions.length = 0;
    state.selected.clear();
    renderFileList();
    updateAllSelectors();
    renderAnalysis();
  });

  // ── Message count file ────────────────────────────
  $('wc-file').addEventListener('change', () => {
    state.wc.fileId = $('wc-file').value;
    renderWordCount();
  });

  // ── Keyword controls ──────────────────────────────
  $('kw-period').addEventListener('change', () => {
    state.kw.period = $('kw-period').value;
    state.kw.exactPeriod = false;
    const parsed = parsePeriodKey(state.kw.period, getActiveKwScale());
    Object.assign(state.kw.comp, parsed);
    updateKwCompositeDropdowns(true);
    renderKeywords();
  });
  $('kw-topn').addEventListener('change', () => {
    state.kw.topN = parseInt($('kw-topn').value, 10);
    renderKeywords();
  });
  $('kw-min-count').addEventListener('change', () => {
    state.kw.minCount = parseInt($('kw-min-count').value, 10) || 1;
    renderKeywords();
  });
  $('kw-highlight').addEventListener('change', () => {
    state.cv.highlightCount = clamp(parseInt($('kw-highlight').value, 10) || 0, 0, 50);
    renderContent();
    refreshAISummaryHighlight();
  });
  $('kw-decay').addEventListener('change', () => {
    state.cv.highlightDecay = parseInt($('kw-decay').value, 10) || 0;
    renderContent();
    refreshAISummaryHighlight();
  });

  // Composite dropdown cascade
  $('kw-year').addEventListener('change', () => {
    state.kw.comp.year = $('kw-year').value;
    state.kw.exactPeriod = false;
    Object.assign(state.kw.comp, { month: null, week: null, day: null, hour: null, minute: null });
    updateKwCompositeDropdowns();
    renderKeywords();
  });
  $('kw-month').addEventListener('change', () => {
    state.kw.comp.month = $('kw-month').value;
    state.kw.exactPeriod = false;
    Object.assign(state.kw.comp, { week: null, day: null, hour: null, minute: null });
    updateKwCompositeDropdowns();
    renderKeywords();
  });
  $('kw-week').addEventListener('change', () => {
    state.kw.comp.week = $('kw-week').value;
    state.kw.exactPeriod = false;
    updateKwCompositeDropdowns();
    renderKeywords();
  });
  $('kw-day').addEventListener('change', () => {
    state.kw.comp.day = $('kw-day').value;
    state.kw.exactPeriod = false;
    Object.assign(state.kw.comp, { hour: null, minute: null });
    updateKwCompositeDropdowns();
    renderKeywords();
  });
  $('kw-hour').addEventListener('change', () => {
    state.kw.comp.hour = $('kw-hour').value;
    state.kw.exactPeriod = false;
    state.kw.comp.minute = null;
    updateKwCompositeDropdowns();
    renderKeywords();
  });
  $('kw-minute').addEventListener('change', () => {
    state.kw.comp.minute = $('kw-minute').value;
    state.kw.exactPeriod = false;
    updateKwCompositeDropdowns();
    renderKeywords();
  });

  // ── Content controls ──────────────────────────────
  $('cv-file').addEventListener('change', () => {
    state.cv.fileId = $('cv-file').value;
    state.cv.scale = null;
    updateCvPeriods();
    renderContent();
  });
  $('cv-period').addEventListener('change', () => {
    state.cv.period = $('cv-period').value;
    renderContent();
  });
  $('cv-copy-btn').addEventListener('click', copyContent);

  // ── AI Summary controls ────────────────────────────────────
  $('cv-summary-all-btn').addEventListener('click', () => navigateToAISummary('all'));
  $('cv-summary-selected-btn').addEventListener('click', () => navigateToAISummary('selected'));

  setupContentSelectionTracking();

  $('ai-settings-btn').addEventListener('click', () => {
    $('ai-settings-modal').hidden = false;
    $('ai-base-url').value = state.ai.baseUrl;
    $('ai-api-key').value = state.ai.apiKey;
    $('ai-custom-prompt').value = state.ai.customPrompt || getDefaultSummaryPrompt();
    $('ai-models-list').value = (state.ai.models || []).join('\n');
    $('ai-temperature').value = String(state.ai.temperature);
    $('ai-max-tokens').value = String(state.ai.maxTokens || 2048);
    $('ai-timeout').value = String(state.ai.timeout || 60000);
  });

  $('ai-modal-close').addEventListener('click', () => {
    $('ai-settings-modal').hidden = true;
  });

  $('ai-modal-cancel').addEventListener('click', () => {
    $('ai-settings-modal').hidden = true;
  });

  $('ai-modal-save').addEventListener('click', () => {
    state.ai.baseUrl = $('ai-base-url').value.trim() || 'https://api.openclawcn.net';
    state.ai.apiKey = $('ai-api-key').value.trim();
    state.ai.customPrompt = $('ai-custom-prompt').value.trim();
    // Parse models list (newline or comma separated)
    const modelsText = $('ai-models-list').value.trim();
    if (modelsText) {
      state.ai.models = modelsText.split(/[,\n]+/).map(m => m.trim()).filter(Boolean);
    } else {
      state.ai.models = [...DEFAULT_AI_MODELS];
    }
    state.ai.temperature = $('ai-temperature').value;
    state.ai.maxTokens = parseInt($('ai-max-tokens').value, 10) || 2048;
    state.ai.timeout = parseInt($('ai-timeout').value, 10) || 60000;
    saveAISettings();
    updateModelDropdown();
    $('ai-settings-modal').hidden = true;
    showToast('AI设置已保存', 'success');
  });

  $('ai-model').addEventListener('change', () => {
    state.ai.model = $('ai-model').value;
    saveAISettings();
  });

  bindAISummaryCopyButton();
  bindAISummaryRenderedCopyButton();
  bindAISummaryRegenerateButton();

  loadAISettings();
  updateModelDropdown();
  $('ai-temperature').value = String(state.ai.temperature);

  setupContentWheelZones();
}

document.addEventListener('DOMContentLoaded', init);
