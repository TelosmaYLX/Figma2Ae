/* ===== f2a — release notes Markdown renderer =====
 * Renders the small Markdown subset used by GitHub release notes into DOM nodes.
 * UMD: attaches window.F2AMarkdown in browser/CEP and exports in Node.
 * All text is inserted with textContent/createTextNode; raw HTML never becomes DOM.
 */
(function (root, factory) {
  var api = factory();
  if (root) root.F2AMarkdown = api;
  if (typeof module === "object" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis, function () {
  "use strict";

  var ESCAPABLE = /[\\`*_{}\[\]()#+\-.!>~|]/;
  var PUNCTUATION = /[!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~\u00a1-\u00bf\u2010-\u2027\u2030-\u205e\u3000-\u303f\uff01-\uff0f\uff1a-\uff20\uff3b-\uff40\uff5b-\uff65]/;

  function isBlank(line) { return /^\s*$/.test(line); }
  function leadingSpaces(line) { var m = /^ */.exec(line); return m ? m[0].length : 0; }
  function dedent(line, count) {
    var i = 0;
    while (i < count && line.charAt(i) === " ") i++;
    return line.slice(i);
  }
  function countRun(src, index, ch) {
    var n = 0;
    while (src.charAt(index + n) === ch) n++;
    return n;
  }
  function countChar(src, ch) {
    var n = 0;
    for (var i = 0; i < src.length; i++) if (src.charAt(i) === ch) n++;
    return n;
  }
  function isPunctuation(ch) { return !!ch && PUNCTUATION.test(ch); }

  // ---- Block parsing --------------------------------------------------------

  function matchFence(line) {
    var m = /^ {0,3}(`{3,}|~{3,})([\s\S]*)$/.exec(line);
    if (!m) return null;
    var marker = m[1], info = m[2].trim();
    if (marker.charAt(0) === "`" && info.indexOf("`") !== -1) return null;
    return {char: marker.charAt(0), len: marker.length, info: info, indent: leadingSpaces(line)};
  }

  function isHr(line) {
    return /^ {0,3}(?:(?:\*[ \t]*){3,}|(?:-[ \t]*){3,}|(?:_[ \t]*){3,})$/.test(line);
  }

  function matchListLine(line) {
    var m = /^( *)([-+*]|\d{1,9}[.)])(?:([ \t]+)([\s\S]*)|[ \t]*)$/.exec(line);
    if (!m) return null;
    var indent = m[1].length, marker = m[2], gap = m[3] ? m[3].length : 0;
    var ordered = /\d/.test(marker.charAt(0));
    var contentStart = indent + marker.length + (gap > 4 ? 1 : Math.max(gap, 1));
    var content = gap > 4 ? line.slice(contentStart) : (m[4] || "");
    return {
      indent: indent, marker: marker, ordered: ordered,
      start: ordered ? parseInt(marker, 10) : 1,
      contentStart: contentStart, content: content
    };
  }

  function splitTableRow(line) {
    var s = line.trim();
    if (s.charAt(0) === "|") s = s.slice(1);
    if (s.length && s.charAt(s.length - 1) === "|") {
      var slashes = 0;
      for (var b = s.length - 2; b >= 0 && s.charAt(b) === "\\"; b--) slashes++;
      if (slashes % 2 === 0) s = s.slice(0, -1);
    }
    var cells = [], cur = "", i = 0, n = s.length;
    while (i < n) {
      var ch = s.charAt(i);
      if (ch === "\\" && i + 1 < n) { cur += ch + s.charAt(i + 1); i += 2; continue; }
      if (ch === "`") {
        var run = countRun(s, i, "`");
        var close = findCodeSpanClose(s, i + run, run);
        if (close !== -1) { cur += s.slice(i, close + run); i = close + run; continue; }
        cur += s.slice(i, i + run); i += run; continue;
      }
      if (ch === "|") { cells.push(cur.trim()); cur = ""; i++; continue; }
      cur += ch; i++;
    }
    cells.push(cur.trim());
    return cells;
  }

  function parseTableSeparator(line) {
    if (line.indexOf("-") === -1) return null;
    var cells = splitTableRow(line), aligns = [];
    for (var i = 0; i < cells.length; i++) {
      var cell = cells[i];
      if (!/^:?-{3,}:?$/.test(cell)) return null;
      var left = cell.charAt(0) === ":", right = cell.charAt(cell.length - 1) === ":";
      aligns.push(left && right ? "center" : left ? "left" : right ? "right" : "");
    }
    return aligns.length ? aligns : null;
  }

  function tableAt(lines, i) {
    var line = lines[i];
    if (line.indexOf("|") === -1 || i + 1 >= lines.length) return null;
    var aligns = parseTableSeparator(lines[i + 1]);
    if (!aligns) return null;
    var header = splitTableRow(line);
    if (header.length !== aligns.length) return null;
    return {aligns: aligns, header: header};
  }

  function startsBlock(lines, i) {
    var line = lines[i];
    if (matchFence(line)) return true;
    if (/^ {0,3}#{1,6}(?:[ \t]|$)/.test(line)) return true;
    if (isHr(line)) return true;
    if (/^ {0,3}>/.test(line)) return true;
    if (matchListLine(line)) return true;
    return !!tableAt(lines, i);
  }

  function parseBlocks(lines) {
    var blocks = [], i = 0, n = lines.length;
    while (i < n) {
      var line = lines[i];
      if (isBlank(line)) { i++; continue; }

      var fence = matchFence(line);
      if (fence) {
        var closeRe = new RegExp("^ {0,3}" + (fence.char === "`" ? "`" : "~") + "{" + fence.len + ",}[ \\t]*$");
        var codeLines = [];
        i++;
        while (i < n && !closeRe.test(lines[i])) {
          codeLines.push(dedent(lines[i], Math.min(fence.indent, leadingSpaces(lines[i]))));
          i++;
        }
        if (i < n) i++;
        blocks.push({type: "code", lang: fence.info.split(/\s+/)[0] || "", text: codeLines.join("\n")});
        continue;
      }

      var hm = /^ {0,3}(#{1,6})(?:[ \t]+([\s\S]*?))?[ \t]*$/.exec(line);
      if (hm) {
        var heading = (hm[2] || "").replace(/[ \t]+#+[ \t]*$/, "");
        blocks.push({type: "heading", level: hm[1].length, children: parseInline(heading)});
        i++; continue;
      }

      if (isHr(line)) { blocks.push({type: "hr"}); i++; continue; }

      if (/^ {0,3}>/.test(line)) {
        var quoted = [];
        while (i < n) {
          if (/^ {0,3}>/.test(lines[i])) { quoted.push(lines[i].replace(/^ {0,3}> ?/, "")); i++; }
          else if (isBlank(lines[i]) && i + 1 < n && /^ {0,3}>/.test(lines[i + 1])) { quoted.push(""); i++; }
          else break;
        }
        blocks.push({type: "blockquote", children: parseBlocks(quoted)});
        continue;
      }

      var table = tableAt(lines, i);
      if (table) {
        var cols = table.aligns.length, headers = [], body = [];
        for (var hc = 0; hc < cols; hc++) headers.push(parseInline(table.header[hc] || ""));
        i += 2;
        while (i < n && !isBlank(lines[i]) && lines[i].indexOf("|") !== -1) {
          var cells = splitTableRow(lines[i]), parsed = [];
          for (var rc = 0; rc < cols; rc++) parsed.push(parseInline(cells[rc] || ""));
          body.push(parsed); i++;
        }
        blocks.push({type: "table", align: table.aligns, header: headers, rows: body});
        continue;
      }

      if (matchListLine(line)) {
        var listed = parseList(lines, i);
        blocks.push(listed.block); i = listed.next; continue;
      }

      var para = [];
      while (i < n && !isBlank(lines[i])) {
        if (para.length) {
          var setext = /^ {0,3}(=+|-+)[ \t]*$/.exec(lines[i]);
          if (setext) {
            blocks.push({
              type: "heading",
              level: setext[1].charAt(0) === "=" ? 1 : 2,
              children: parseInline(para.join("\n"))
            });
            i++; para = null; break;
          }
          if (startsBlock(lines, i)) break;
        }
        para.push(lines[i]); i++;
      }
      if (para) blocks.push({type: "paragraph", children: parseInline(para.join("\n"))});
    }
    return blocks;
  }

  function sameList(lm, first) {
    if (lm.indent !== first.indent || lm.ordered !== first.ordered) return false;
    if (first.ordered) return lm.marker.charAt(lm.marker.length - 1) === first.marker.charAt(first.marker.length - 1);
    return lm.marker === first.marker;
  }

  function parseList(lines, start) {
    var first = matchListLine(lines[start]);
    var baseIndent = first.indent, ordered = first.ordered, startNum = first.start;
    var items = [], i = start, n = lines.length;
    while (i < n) {
      var lm = matchListLine(lines[i]);
      if (!lm || !sameList(lm, first)) break;
      var contentStart = lm.contentStart;
      var itemLines = [lm.content];
      i++;
      while (i < n) {
        var line = lines[i];
        if (isBlank(line)) {
          var j = i;
          while (j < n && isBlank(lines[j])) j++;
          if (j < n && leadingSpaces(lines[j]) >= contentStart) {
            while (i < j) { itemLines.push(""); i++; }
            continue;
          }
          break;
        }
        var next = matchListLine(line);
        var lead = leadingSpaces(line);
        if (next) {
          if (next.indent >= contentStart) {
            itemLines.push(dedent(line, contentStart)); i++; continue;
          }
          if (next.indent <= baseIndent) break;
          itemLines.push(dedent(line, Math.min(contentStart, next.indent))); i++; continue;
        }
        if (lead >= contentStart) { itemLines.push(dedent(line, contentStart)); i++; continue; }
        if (lead > baseIndent) { itemLines.push(dedent(line, Math.min(contentStart, lead))); i++; continue; }
        if (startsBlock(lines, i)) break;
        itemLines.push(line.replace(/^ +/, "")); i++;
      }
      items.push({children: parseBlocks(itemLines)});
      var k = i;
      while (k < n && isBlank(lines[k])) k++;
      if (k < n) {
        var nextItem = matchListLine(lines[k]);
        if (nextItem && sameList(nextItem, first)) { i = k; continue; }
      }
      break;
    }
    return {block: {type: "list", ordered: ordered, start: ordered ? startNum : 1, items: items}, next: i};
  }

  // ---- Inline parsing -------------------------------------------------------

  function delimiterFlanking(src, start, end) {
    var before = start > 0 ? src.charAt(start - 1) : "";
    var after = end < src.length ? src.charAt(end) : "";
    var beforeWs = !before || /\s/.test(before);
    var afterWs = !after || /\s/.test(after);
    var beforePunct = !beforeWs && isPunctuation(before);
    var afterPunct = !afterWs && isPunctuation(after);
    return {
      beforeWs: beforeWs, afterWs: afterWs, beforePunct: beforePunct, afterPunct: afterPunct,
      left: !afterWs && (!afterPunct || beforeWs || beforePunct),
      right: !beforeWs && (!beforePunct || afterWs || afterPunct)
    };
  }

  function findCodeSpanClose(src, from, runLen) {
    var i = from;
    while (i < src.length) {
      var idx = src.indexOf("`", i);
      if (idx === -1) return -1;
      var run = countRun(src, idx, "`");
      if (run === runLen) return idx;
      i = idx + run;
    }
    return -1;
  }

  function findClosingDelimiter(src, from, ch, needLen) {
    var i = from, n = src.length;
    while (i < n) {
      var c = src.charAt(i);
      if (c === "\\" && i + 1 < n) { i += 2; continue; }
      if (c === "`") {
        var r = countRun(src, i, "`");
        var close = findCodeSpanClose(src, i + r, r);
        if (close !== -1) { i = close + r; continue; }
        i += r; continue;
      }
      if (c !== ch) { i++; continue; }
      var run = countRun(src, i, ch);
      var f = delimiterFlanking(src, i, i + run);
      var canClose = ch === "_" ? (f.right && (!f.left || f.afterPunct)) : f.right;
      if (canClose && run >= needLen) return i;
      i += run;
    }
    return -1;
  }

  function safeUrl(url) {
    var value = String(url == null ? "" : url).trim();
    if (!value || /[\u0000-\u001f\u007f]/.test(value)) return "";
    return /^(?:https?:\/\/|mailto:)/i.test(value) ? value : "";
  }

  function parseLinkTitle(rest) {
    if (!rest) return "";
    var a = rest.charAt(0), b = rest.charAt(rest.length - 1);
    if ((a === "\"" && b === "\"") || (a === "'" && b === "'") || (a === "(" && b === ")")) rest = rest.slice(1, -1);
    return rest.replace(/\\(["'()\\])/g, "$1");
  }

  function parseLinkAt(src, i) {
    var image = src.charAt(i) === "!" && src.charAt(i + 1) === "[";
    var open = image ? i + 1 : i;
    if (src.charAt(open) !== "[") return null;
    var j = open + 1, depth = 1;
    while (j < src.length && depth > 0) {
      var c = src.charAt(j);
      if (c === "\\" && j + 1 < src.length) { j += 2; continue; }
      if (c === "`") {
        var run = countRun(src, j, "`");
        var codeClose = findCodeSpanClose(src, j + run, run);
        if (codeClose !== -1) { j = codeClose + run; continue; }
        j += run; continue;
      }
      if (c === "[") depth++;
      else if (c === "]") { depth--; if (depth === 0) break; }
      j++;
    }
    if (depth !== 0 || src.charAt(j + 1) !== "(") return null;
    var k = j + 2, pDepth = 1, inAngle = false, quote = "", prev = "(";
    while (k < src.length) {
      var d = src.charAt(k);
      if (d === "\\" && k + 1 < src.length) { prev = d; k += 2; continue; }
      if (quote) { if (d === quote) quote = ""; prev = d; k++; continue; }
      if (inAngle) { if (d === ">") inAngle = false; prev = d; k++; continue; }
      if (d === "<") { inAngle = true; prev = d; k++; continue; }
      if ((d === "\"" || d === "'") && /\s/.test(prev)) { quote = d; prev = d; k++; continue; }
      if (d === "(") pDepth++;
      else if (d === ")") { pDepth--; if (pDepth === 0) break; }
      prev = d; k++;
    }
    if (pDepth !== 0) return null;
    var dest = src.slice(j + 2, k).trim(), url = "", title = "";
    if (dest.charAt(0) === "<") {
      var gt = dest.indexOf(">");
      if (gt === -1) return null;
      url = dest.slice(1, gt);
      title = parseLinkTitle(dest.slice(gt + 1).trim());
    } else {
      var m = /^([^\s]+)([\s\S]*)$/.exec(dest);
      if (m) { url = m[1]; title = parseLinkTitle(m[2].trim()); }
    }
    return {image: image, label: src.slice(open + 1, j), href: safeUrl(url), title: title, end: k + 1};
  }

  function trimUrl(url) {
    var out = url;
    while (out.length) {
      var last = out.charAt(out.length - 1);
      if (/[.,;:!?，。；：！？、]/.test(last)) { out = out.slice(0, -1); continue; }
      if (last === ")" && countChar(out, ")") > countChar(out, "(")) { out = out.slice(0, -1); continue; }
      if (last === "）" && countChar(out, "）") > countChar(out, "（")) { out = out.slice(0, -1); continue; }
      if (last === "]" && countChar(out, "]") > countChar(out, "[")) { out = out.slice(0, -1); continue; }
      if (last === "}" && countChar(out, "}") > countChar(out, "{")) { out = out.slice(0, -1); continue; }
      break;
    }
    return out;
  }

  function mergeText(tokens) {
    var out = [];
    for (var i = 0; i < tokens.length; i++) {
      var t = tokens[i];
      if (t.type === "text") {
        if (out.length && out[out.length - 1].type === "text") out[out.length - 1] = {type: "text", text: out[out.length - 1].text + t.text};
        else out.push({type: "text", text: t.text});
      } else out.push(t);
    }
    return out;
  }

  function plainInlineText(tokens) {
    var text = "";
    for (var i = 0; i < tokens.length; i++) {
      var t = tokens[i];
      if (t.type === "text" || t.type === "code") text += t.text;
      else if (t.type === "br") text += " ";
      else if (t.type === "image") text += t.alt || "";
      else if (t.children) text += plainInlineText(t.children);
    }
    return text.replace(/\s+/g, " ").trim();
  }

  function parseInline(src, opts) {
    opts = opts || {};
    var tokens = [], buf = "", i = 0, n = src.length;
    function flush() { if (buf) { tokens.push({type: "text", text: buf}); buf = ""; } }
    while (i < n) {
      var c = src.charAt(i);
      if (c === "\n") {
        if (/\\$/.test(buf)) { buf = buf.slice(0, -1); flush(); tokens.push({type: "br"}); i++; continue; }
        if (/ {2,}$/.test(buf)) { buf = buf.replace(/ +$/, ""); flush(); tokens.push({type: "br"}); i++; continue; }
        flush(); tokens.push({type: "text", text: "\n"}); i++; continue;
      }
      if (c === "\\") {
        if (src.charAt(i + 1) === "\n") { flush(); tokens.push({type: "br"}); i += 2; continue; }
        if (i + 1 < n && ESCAPABLE.test(src.charAt(i + 1))) { buf += src.charAt(i + 1); i += 2; continue; }
        buf += "\\"; i++; continue;
      }
      if (c === "`") {
        var run = countRun(src, i, "`");
        var close = findCodeSpanClose(src, i + run, run);
        if (close !== -1) {
          flush();
          var code = src.slice(i + run, close).replace(/\n/g, " ");
          if (code.length >= 2 && code.charAt(0) === " " && code.charAt(code.length - 1) === " " && /[^ ]/.test(code)) code = code.slice(1, -1);
          tokens.push({type: "code", text: code});
          i = close + run; continue;
        }
        buf += src.slice(i, i + run); i += run; continue;
      }
      if (c === "!" && src.charAt(i + 1) === "[") {
        var img = parseLinkAt(src, i);
        if (img) {
          flush();
          if (img.href && img.image) tokens.push({type: "image", src: img.href, alt: plainInlineText(parseInline(img.label, {disableLinks: true})), title: img.title});
          else tokens.push({type: "text", text: img.label});
          i = img.end; continue;
        }
      }
      if (c === "[" && !opts.disableLinks) {
        var link = parseLinkAt(src, i);
        if (link) {
          flush();
          if (link.href) tokens.push({type: "link", href: link.href, title: link.title, children: parseInline(link.label, {disableLinks: true})});
          else tokens.push({type: "text", text: link.label});
          i = link.end; continue;
        }
      }
      if (c === "<") {
        var rest = src.slice(i);
        var am = /^<((?:https?:\/\/|mailto:)[^<>\s]+)>/i.exec(rest);
        if (am) {
          var ahref = safeUrl(am[1]);
          if (ahref) {
            flush();
            tokens.push({type: "link", href: ahref, title: "", children: [{type: "text", text: am[1].replace(/^mailto:/i, "")}]});
            i += am[0].length; continue;
          }
        }
        var em = /^<([A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,})>/.exec(rest);
        if (em) {
          flush();
          tokens.push({type: "link", href: "mailto:" + em[1], title: "", children: [{type: "text", text: em[1]}]});
          i += em[0].length; continue;
        }
      }
      if ((c === "h" || c === "H") && !opts.disableLinks && /^https?:\/\//i.test(src.slice(i, i + 8))) {
        var before = i > 0 ? src.charAt(i - 1) : "";
        if (!before || !/[A-Za-z0-9_@.\-\/:]/.test(before)) {
          var um = /^https?:\/\/[^\s<>"'`]+/i.exec(src.slice(i));
          if (um) {
            var bare = trimUrl(um[0]);
            if (bare.length > 8) {
              flush();
              tokens.push({type: "link", href: bare, title: "", children: [{type: "text", text: bare}]});
              i += bare.length; continue;
            }
          }
        }
      }
      if (c === "*" || c === "_" || c === "~") {
        var dRun = countRun(src, i, c);
        var f = delimiterFlanking(src, i, i + dRun);
        var canOpen = c === "_" ? (f.left && (!f.right || f.beforePunct)) : f.left;
        var use = 0;
        if (canOpen) {
          if (c === "~") use = dRun >= 2 ? 2 : 0;
          else use = dRun >= 3 ? 3 : (dRun >= 2 ? 2 : 1);
        }
        if (use) {
          var dClose = findClosingDelimiter(src, i + use, c, use);
          if (dClose !== -1) {
            flush();
            var inner = parseInline(src.slice(i + use, dClose), opts);
            var node;
            if (c === "~") node = {type: "del", children: inner};
            else if (use === 1) node = {type: "em", children: inner};
            else if (use === 2) node = {type: "strong", children: inner};
            else node = {type: "strong", children: [{type: "em", children: inner}]};
            tokens.push(node);
            i = dClose + use; continue;
          }
        }
        buf += src.slice(i, i + dRun); i += dRun; continue;
      }
      buf += c; i++;
    }
    flush();
    return mergeText(tokens);
  }

  function parseMarkdown(source) {
    var text = String(source == null ? "" : source).replace(/\r\n?/g, "\n").replace(/\t/g, "    ");
    return parseBlocks(text.split("\n"));
  }

  // ---- DOM rendering --------------------------------------------------------

  function appendInlines(parent, tokens, doc) {
    for (var i = 0; i < tokens.length; i++) parent.appendChild(buildInline(tokens[i], doc));
  }

  function buildInline(token, doc) {
    var node, tag;
    if (token.type === "text") return doc.createTextNode(token.text);
    if (token.type === "br") return doc.createElement("br");
    if (token.type === "code") {
      node = doc.createElement("code");
      node.textContent = token.text;
      return node;
    }
    if (token.type === "strong" || token.type === "em" || token.type === "del") {
      tag = token.type === "del" ? "del" : token.type;
      node = doc.createElement(tag);
      appendInlines(node, token.children, doc);
      return node;
    }
    if (token.type === "link") {
      node = doc.createElement("a");
      node.setAttribute("href", token.href);
      node.setAttribute("target", "_blank");
      node.setAttribute("rel", "noopener noreferrer");
      if (token.title) node.setAttribute("title", token.title);
      appendInlines(node, token.children, doc);
      return node;
    }
    if (token.type === "image") {
      node = doc.createElement("img");
      node.setAttribute("src", token.src);
      node.setAttribute("alt", token.alt || "");
      if (token.title) node.setAttribute("title", token.title);
      node.setAttribute("loading", "lazy");
      node.setAttribute("referrerpolicy", "no-referrer");
      return node;
    }
    return doc.createTextNode("");
  }

  function appendBlocks(parent, blocks, doc) {
    for (var i = 0; i < blocks.length; i++) parent.appendChild(buildBlock(blocks[i], doc));
  }

  function buildBlock(block, doc) {
    var node, i, c;
    if (block.type === "heading") {
      node = doc.createElement("h" + block.level);
      appendInlines(node, block.children, doc);
      return node;
    }
    if (block.type === "paragraph") {
      node = doc.createElement("p");
      appendInlines(node, block.children, doc);
      return node;
    }
    if (block.type === "code") {
      var pre = doc.createElement("pre"), code = doc.createElement("code");
      code.textContent = block.text;
      pre.appendChild(code);
      return pre;
    }
    if (block.type === "hr") return doc.createElement("hr");
    if (block.type === "blockquote") {
      node = doc.createElement("blockquote");
      appendBlocks(node, block.children, doc);
      return node;
    }
    if (block.type === "list") {
      node = doc.createElement(block.ordered ? "ol" : "ul");
      if (block.ordered && block.start !== 1 && block.start != null) node.setAttribute("start", String(block.start));
      for (i = 0; i < block.items.length; i++) {
        var li = doc.createElement("li");
        appendBlocks(li, block.items[i].children, doc);
        node.appendChild(li);
      }
      return node;
    }
    if (block.type === "table") {
      var table = doc.createElement("table"), thead = doc.createElement("thead"), headRow = doc.createElement("tr");
      for (i = 0; i < block.header.length; i++) {
        var th = doc.createElement("th");
        if (block.align[i]) th.className = "md-align-" + block.align[i];
        appendInlines(th, block.header[i], doc);
        headRow.appendChild(th);
      }
      thead.appendChild(headRow); table.appendChild(thead);
      var tbody = doc.createElement("tbody");
      for (var r = 0; r < block.rows.length; r++) {
        var row = doc.createElement("tr");
        for (c = 0; c < block.rows[r].length; c++) {
          var td = doc.createElement("td");
          if (block.align[c]) td.className = "md-align-" + block.align[c];
          appendInlines(td, block.rows[r][c], doc);
          row.appendChild(td);
        }
        tbody.appendChild(row);
      }
      table.appendChild(tbody);
      return table;
    }
    return doc.createElement("div");
  }

  function renderMarkdown(container, markdown, doc) {
    if (!container) return container;
    doc = doc || container.ownerDocument || (typeof document !== "undefined" ? document : null);
    if (!doc) { container.textContent = String(markdown == null ? "" : markdown); return container; }
    container.textContent = "";
    var blocks = parseMarkdown(markdown);
    for (var i = 0; i < blocks.length; i++) container.appendChild(buildBlock(blocks[i], doc));
    return container;
  }

  return {parse: parseMarkdown, parseInline: parseInline, render: renderMarkdown};
});
