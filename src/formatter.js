"use strict";

const {
    tokenize,
    matchingIndex,
    COMPONENT_KEYWORDS,
    TYPE_KEYWORDS
} = require("./tokenizer");

const BINARY_OPS = new Set([
    "=",
    "+=",
    "&=",
    "+",
    "-",
    "*",
    "/",
    "%",
    "==",
    "!=",
    "<",
    ">",
    "<=",
    ">=",
    "&&",
    "||",
    "&",
    "|",
    "^",
    "<<",
    ">>",
    "?",
    "@"
]);

const UNARY_OPS = new Set(["+", "-", "~", "!"]);

/**
 * @typedef {object} FormatOptions
 * @property {number} [indentSize]
 * @property {boolean} [stackSwHw]
 * @property {number} [wrapColumn]
 * @property {boolean} [wrapDescriptions]
 * @property {string} [eol]
 */

class Printer {
    constructor(indentSize) {
        this.indentSize = indentSize;
        this.indent = 0;
        this.parts = [];
        this.atLineStart = true;
    }

    indentStr() {
        return " ".repeat(Math.max(0, this.indent) * this.indentSize);
    }

    lastPart() {
        return this.parts.length ? this.parts[this.parts.length - 1] : "";
    }

    lastNonWsChar() {
        for (let i = this.parts.length - 1; i >= 0; i--) {
            const s = this.parts[i].replace(/[ \t\r\n]+$/, "");
            if (s.length) {
                return s[s.length - 1];
            }
        }
        return "";
    }

    endsWithNewline() {
        return this.parts.length > 0 && this.lastPart().endsWith("\n");
    }

    hasBlankLineJustNow() {
        const s = this.parts.join("");
        return /(?:\n[ \t]*){2}$/.test(s);
    }

    text(s) {
        if (s === "") {
            return;
        }
        if (this.atLineStart && s !== "\n") {
            const indent = this.indentStr();
            if (indent) {
                this.parts.push(indent);
            }
            this.atLineStart = false;
        }
        this.parts.push(s);
        if (s.endsWith("\n")) {
            this.atLineStart = true;
        } else if (s.includes("\n")) {
            this.atLineStart = false;
        }
    }

    space() {
        if (this.atLineStart) {
            return;
        }
        const last = this.lastPart();
        if (!last || last.endsWith(" ") || last.endsWith("\n") || last.endsWith("\t")) {
            return;
        }
        this.parts.push(" ");
    }

    newline() {
        while (this.parts.length) {
            const last = this.parts[this.parts.length - 1];
            if (last === "") {
                this.parts.pop();
                continue;
            }
            if (/[ \t]+$/.test(last) && !last.includes("\n")) {
                const trimmed = last.replace(/[ \t]+$/, "");
                this.parts.pop();
                if (trimmed) {
                    this.parts.push(trimmed);
                }
                continue;
            }
            break;
        }
        this.parts.push("\n");
        this.atLineStart = true;
    }

    result() {
        let s = this.parts.join("").replace(/[ \t]+$/gm, "");
        s = s.replace(/\n{3,}/g, "\n\n");
        s = s.replace(/^\n+/, "");
        if (s.length && !s.endsWith("\n")) {
            s += "\n";
        }
        return s;
    }
}

/**
 * @param {string} text
 * @returns {string}
 */
function detectEol(text) {
    return text.includes("\r\n") ? "\r\n" : "\n";
}

/**
 * @param {import("./tokenizer").Token[]} tokens
 * @param {number} index
 */
function skipComments(tokens, index) {
    while (index < tokens.length && tokens[index].type === "comment") {
        index++;
    }
    return index;
}

/**
 * @param {import("./tokenizer").Token[]} tokens
 * @param {number} index
 */
function isUnary(op, prev) {
    if (!UNARY_OPS.has(op.value)) {
        return false;
    }
    if (!prev) {
        return true;
    }
    if (prev.type === "ident" || prev.type === "number" || prev.type === "string" || prev.type === "macro") {
        return false;
    }
    if (prev.type === "punct" && (prev.value === ")" || prev.value === "]" || prev.value === "}")) {
        return false;
    }
    return true;
}

/**
 * @param {string} inner
 * @returns {string}
 */
function unquote(inner) {
    if (inner.length >= 2 && inner.startsWith('"') && inner.endsWith('"')) {
        return inner.slice(1, -1);
    }
    return inner;
}

/**
 * @param {string} text
 * @returns {string}
 */
function dedentText(text) {
    let lines = text.split("\n");
    if (lines.length && lines[0].trim() === "") {
        lines = lines.slice(1);
    }
    if (lines.length && lines[lines.length - 1].trim() === "") {
        lines = lines.slice(0, -1);
    }
    let minIndent = Infinity;
    for (const line of lines) {
        if (!line.trim()) {
            continue;
        }
        const match = line.match(/^[ \t]*/);
        minIndent = Math.min(minIndent, match ? match[0].length : 0);
    }
    if (!isFinite(minIndent)) {
        minIndent = 0;
    }
    return lines.map((line) => (line.trim() ? line.slice(minIndent) : "")).join("\n");
}

/**
 * @param {string} text
 * @param {number} width
 * @returns {string}
 */
function wrapText(text, width) {
    width = Math.max(20, width);
    const paragraphs = text.split(/\n[ \t]*\n/);
    return paragraphs
        .map((paragraph) => {
            const words = paragraph.trim().split(/\s+/).filter(Boolean);
            if (!words.length) {
                return "";
            }
            const lines = [];
            let current = "";
            for (const word of words) {
                if (!current) {
                    current = word;
                } else if (current.length + 1 + word.length <= width) {
                    current += " " + word;
                } else {
                    lines.push(current);
                    current = word;
                }
            }
            if (current) {
                lines.push(current);
            }
            return lines.join("\n");
        })
        .join("\n\n");
}

/**
 * @param {import("./tokenizer").Token[]} tokens
 * @param {number} from
 * @param {number} to
 * @returns {string | null}
 */
function statementPropertyName(tokens, from, to) {
    const sig = [];
    for (let i = from; i < to && i < tokens.length; i++) {
        if (tokens[i].type !== "comment" && tokens[i].type !== "preprocessor" && tokens[i].type !== "perl") {
            sig.push(tokens[i]);
        }
    }
    if (!sig.length) {
        return null;
    }
    let idx = 0;
    if (sig[0].type === "ident" && sig[0].value === "default") {
        idx = 1;
    }
    if (idx >= sig.length || sig[idx].type !== "ident") {
        return null;
    }
    if (sig[idx + 1] && sig[idx + 1].value === "->") {
        if (sig[idx + 2] && sig[idx + 2].type === "ident") {
            return sig[idx + 2].value;
        }
        return null;
    }
    const name = sig[idx].value;
    if (COMPONENT_KEYWORDS.has(name) || TYPE_KEYWORDS.has(name)) {
        return null;
    }
    if (sig.length === 1 || (sig[idx + 1] && (sig[idx + 1].value === "=" || sig[idx + 1].value === ";"))) {
        return name;
    }
    return null;
}

/**
 * @param {import("./tokenizer").Token[]} tokens
 * @param {number} afterSemi
 */
function nextStatementRange(tokens, afterSemi) {
    let start = skipComments(tokens, afterSemi);
    if (start >= tokens.length) {
        return null;
    }
    const first = tokens[start];
    if (first.type !== "ident" && first.type !== "punct") {
        return null;
    }
    if (first.value === "}" || first.value === "{" || COMPONENT_KEYWORDS.has(first.value)) {
        return null;
    }
    for (let i = start; i < tokens.length; i++) {
        if (tokens[i].type === "comment" && tokens[i].newlinesBefore > 0) {
            return null;
        }
        if (tokens[i].value === "{" || tokens[i].value === "}") {
            return null;
        }
        if (tokens[i].value === ";") {
            return { start, end: i };
        }
    }
    return null;
}

/**
 * @param {import("./tokenizer").Token[]} tokens
 * @param {number} openIndex
 * @param {number} closeIndex
 */
function braceHasSemicolon(tokens, openIndex, closeIndex) {
    for (let i = openIndex + 1; i < closeIndex; i++) {
        if (tokens[i].type === "punct" && tokens[i].value === ";") {
            return true;
        }
    }
    return false;
}

/**
 * @param {import("./tokenizer").Token[]} tokens
 * @param {number} index
 */
function isDescString(tokens, index) {
    let j = index - 1;
    while (j >= 0 && tokens[j].type === "comment") {
        j--;
    }
    if (j < 0 || tokens[j].value !== "=") {
        return false;
    }
    j--;
    while (j >= 0 && tokens[j].type === "comment") {
        j--;
    }
    return j >= 0 && tokens[j].type === "ident" && tokens[j].value === "desc";
}

/**
 * @param {string} text
 * @param {FormatOptions} [options]
 * @returns {string}
 */
function formatSystemRdl(text, options) {
    options = options || {};
    const indentSize = options.indentSize == null ? 4 : options.indentSize;
    const stackSwHw = !!options.stackSwHw;
    const wrapColumn = options.wrapColumn == null ? 100 : options.wrapColumn;
    const wrapDescriptions = options.wrapDescriptions !== false;
    const eol = options.eol || detectEol(text);

    const tokens = tokenize(text);
    const p = new Printer(indentSize);
    let i = 0;
    let bracketDepth = 0;
    let lastEmitted = null;

    function prevEmittedOperand() {
        return lastEmitted && (
            lastEmitted.type === "ident" ||
            lastEmitted.type === "number" ||
            lastEmitted.type === "string" ||
            lastEmitted.type === "macro" ||
            (lastEmitted.type === "punct" && (lastEmitted.value === ")" || lastEmitted.value === "]" || lastEmitted.value === "}"))
        );
    }

    function maybeBlankLine(tok) {
        if (tok.newlinesBefore < 2) {
            return;
        }
        if (tok.type === "punct" && (tok.value === "{" || tok.value === "}" || tok.value === "," || tok.value === ";" || tok.value === ")" || tok.value === "(")) {
            return;
        }
        if (!p.atLineStart) {
            p.newline();
        }
        if (!p.hasBlankLineJustNow()) {
            p.newline();
        }
    }

    function emitComment(tok, trailing) {
        const value = tok.value.replace(/[ \t]+$/gm, "");
        const lines = value.split("\n");
        if (trailing && !p.atLineStart && lines.length === 1) {
            p.space();
            p.text(value);
            return;
        }
        maybeBlankLine(tok);
        if (!p.atLineStart) {
            p.newline();
        }
        p.text(lines[0]);
        for (let n = 1; n < lines.length; n++) {
            p.parts.push("\n");
            p.parts.push(lines[n].replace(/[ \t]+$/, ""));
            p.atLineStart = false;
        }
        if (!trailing) {
            p.newline();
        }
    }

    function emitString(tok) {
        if (wrapDescriptions && isDescString(tokens, i) && tok.value.startsWith('"')) {
            const content = dedentText(unquote(tok.value));
            const indentWidth = p.indent * indentSize;
            const single = `${" ".repeat(indentWidth)}desc = "${content}";`;
            const needsWrap = content.includes("\n") || single.length > wrapColumn;
            if (needsWrap && content.length) {
                const wrapped = wrapText(content, wrapColumn - indentWidth);
                p.space();
                p.text('"');
                p.newline();
                wrapped.split("\n").forEach((line) => {
                    p.text(line);
                    p.newline();
                });
                p.text('"');
                lastEmitted = tok;
                return;
            }
        }
        if (prevEmittedOperand() || (lastEmitted && lastEmitted.type === "punct" && BINARY_OPS.has(lastEmitted.value))) {
            p.space();
        } else if (lastEmitted && lastEmitted.type === "ident") {
            p.space();
        } else if (lastEmitted && lastEmitted.type === "punct" && lastEmitted.value === "=") {
            p.space();
        }
        p.text(tok.value);
        lastEmitted = tok;
    }

    function needsSpaceBeforeOperand() {
        if (!lastEmitted) {
            return false;
        }
        if (p.lastPart().endsWith(" ")) {
            return false;
        }
        if (
            lastEmitted.type === "ident" ||
            lastEmitted.type === "number" ||
            lastEmitted.type === "string" ||
            lastEmitted.type === "macro"
        ) {
            return true;
        }
        if (lastEmitted.type === "punct") {
            const v = lastEmitted.value;
            return v === ")" || v === "]" || v === "}";
        }
        return false;
    }

    function emitIdentLike(tok) {
        maybeBlankLine(tok);
        if (needsSpaceBeforeOperand()) {
            p.space();
        }
        p.text(tok.value);
        lastEmitted = tok;
    }

    function emitPunct(tok) {
        const v = tok.value;

        if (v === "{" || v === "}" || v === "#" || v === ";") {
            return false;
        }

        if ((v === "+" || v === "-" || v === "~" || v === "!") && isUnary(tok, lastEmitted)) {
            if (lastEmitted && lastEmitted.type !== "punct") {
                p.space();
            } else if (lastEmitted && (BINARY_OPS.has(lastEmitted.value) || lastEmitted.value === "," || lastEmitted.value === "(" || lastEmitted.value === "=")) {
                if (lastEmitted.value === "," || BINARY_OPS.has(lastEmitted.value)) {
                    p.space();
                }
            }
            p.text(v);
            lastEmitted = tok;
            return true;
        }

        if (v === ":") {
            if (bracketDepth > 0) {
                p.text(":");
            } else {
                p.space();
                p.text(":");
                p.space();
            }
            lastEmitted = tok;
            return true;
        }

        if (BINARY_OPS.has(v)) {
            p.space();
            p.text(v);
            p.space();
            lastEmitted = tok;
            return true;
        }

        if (v === ",") {
            p.text(",");
            p.space();
            lastEmitted = tok;
            return true;
        }

        if (v === "." || v === "->" || v === "::" || v === "#") {
            p.text(v);
            lastEmitted = tok;
            return true;
        }

        if (v === "(") {
            p.text("(");
            lastEmitted = tok;
            return true;
        }

        if (v === ")") {
            p.text(")");
            lastEmitted = tok;
            return true;
        }

        if (v === "[") {
            p.text("[");
            bracketDepth++;
            lastEmitted = tok;
            return true;
        }

        if (v === "]") {
            p.text("]");
            bracketDepth = Math.max(0, bracketDepth - 1);
            lastEmitted = tok;
            return true;
        }

        p.text(v);
        lastEmitted = tok;
        return true;
    }

    function consumeTrailingComment(index) {
        if (index < tokens.length && tokens[index].type === "comment" && tokens[index].newlinesBefore === 0) {
            emitComment(tokens[index], true);
            return index + 1;
        }
        return index;
    }

    function emitOpenBrace(startIndex) {
        let j = startIndex;
        const leadingComments = [];
        while (j < tokens.length && tokens[j].type === "comment") {
            leadingComments.push(tokens[j]);
            j++;
        }
        if (j >= tokens.length || tokens[j].value !== "{") {
            return false;
        }
        const open = j;
        const close = matchingIndex(tokens, open);
        const end = close < 0 ? tokens.length : close;

        const innerComments = [];
        let k = open + 1;
        while (k < end && tokens[k].type === "comment") {
            innerComments.push(tokens[k]);
            k++;
        }
        let innerSig = 0;
        for (let t = open + 1; t < end; t++) {
            if (tokens[t].type !== "comment") {
                innerSig++;
            }
        }

        if (close >= 0 && innerSig === 0 && leadingComments.length === 0 && innerComments.length === 0) {
            if (lastEmitted && lastEmitted.value !== ")") {
                p.space();
            }
            p.text("{}");
            lastEmitted = tokens[close];
            i = consumeTrailingComment(close + 1);
            return true;
        }

        if (close >= 0 && !braceHasSemicolon(tokens, open, close) && leadingComments.length === 0) {
            if (lastEmitted && lastEmitted.value !== ")") {
                p.space();
            }
            p.text("{");
            lastEmitted = tokens[open];
            p.space();
            i = open + 1;
            while (i < close) {
                formatOne();
            }
            p.space();
            p.text("}");
            lastEmitted = tokens[close];
            i = consumeTrailingComment(close + 1);
            return true;
        }

        const inlineComments = leadingComments.filter((c) => c.newlinesBefore === 0);
        const lineComments = leadingComments.filter((c) => c.newlinesBefore > 0);
        for (const c of inlineComments) {
            emitComment(c, true);
        }
        if (lastEmitted && lastEmitted.value !== ")") {
            p.space();
        }
        p.text("{");
        lastEmitted = tokens[open];
        p.newline();
        p.indent++;
        for (const c of lineComments) {
            emitComment(c, false);
        }
        i = open + 1;
        return true;
    }

    function emitCloseBrace() {
        p.indent = Math.max(0, p.indent - 1);
        if (!p.atLineStart) {
            p.newline();
        }
        p.text("}");
        lastEmitted = tokens[i];
        i++;
        while (i < tokens.length) {
            const tok = tokens[i];
            if (tok.type === "comment") {
                if (tok.newlinesBefore === 0) {
                    emitComment(tok, true);
                    i++;
                    continue;
                }
                break;
            }
            if (tok.value === ";") {
                p.text(";");
                lastEmitted = tok;
                i++;
                i = consumeTrailingComment(i);
                p.newline();
                return;
            }
            if (tok.value === "{") {
                break;
            }
            if (tok.type === "ident" && COMPONENT_KEYWORDS.has(tok.value) && tok.newlinesBefore > 0) {
                p.newline();
                return;
            }
            if (tok.type === "preprocessor" || tok.type === "perl") {
                p.newline();
                return;
            }
            if (tok.newlinesBefore >= 2 && tok.type === "ident" && COMPONENT_KEYWORDS.has(tok.value)) {
                p.newline();
                return;
            }
            formatOne();
        }
        if (!p.atLineStart) {
            p.newline();
        }
    }

    function emitParamList() {
        p.space();
        p.text("#(");
        lastEmitted = tokens[i + 1];
        const open = i + 1;
        const close = matchingIndex(tokens, open);
        if (close < 0) {
            i += 2;
            return;
        }
        let innerSig = 0;
        for (let t = open + 1; t < close; t++) {
            if (tokens[t].type !== "comment") {
                innerSig++;
            }
        }
        if (innerSig === 0) {
            p.text(")");
            lastEmitted = tokens[close];
            i = close + 1;
            return;
        }
        p.newline();
        p.indent++;
        i = open + 1;
        while (i < close) {
            if (tokens[i].value === ",") {
                p.text(",");
                lastEmitted = tokens[i];
                i++;
                i = consumeTrailingComment(i);
                p.newline();
                continue;
            }
            formatOne();
        }
        p.indent--;
        if (!p.atLineStart) {
            p.newline();
        }
        p.text(")");
        lastEmitted = tokens[close];
        i = close + 1;
    }

    function emitSemicolon() {
        p.text(";");
        lastEmitted = tokens[i];
        let j = i + 1;
        j = consumeTrailingComment(j);
        const prevRangeStart = (() => {
            for (let k = i - 1; k >= 0; k--) {
                if (tokens[k].value === ";" || tokens[k].value === "{" || tokens[k].value === "}") {
                    return k + 1;
                }
            }
            return 0;
        })();
        const prevProp = statementPropertyName(tokens, prevRangeStart, i);
        const nextRange = nextStatementRange(tokens, j);
        const nextProp = nextRange ? statementPropertyName(tokens, nextRange.start, nextRange.end) : null;
        const swHw = new Set(["sw", "hw"]);
        if (
            stackSwHw &&
            prevProp &&
            nextProp &&
            swHw.has(prevProp) &&
            swHw.has(nextProp) &&
            prevProp !== nextProp
        ) {
            p.space();
            i = j;
            return;
        }
        p.newline();
        i = j;
    }

    function formatOne() {
        const tok = tokens[i];
        if (!tok) {
            return;
        }

        if (tok.type === "comment") {
            let j = i;
            const comments = [];
            while (j < tokens.length && tokens[j].type === "comment") {
                comments.push(tokens[j]);
                j++;
            }
            if (j < tokens.length && tokens[j].value === "{") {
                if (!emitOpenBrace(i)) {
                    emitComment(tok, tok.newlinesBefore === 0 && !p.atLineStart);
                    i++;
                }
                return;
            }
            emitComment(tok, tok.newlinesBefore === 0 && !p.atLineStart);
            i++;
            return;
        }

        if (tok.type === "preprocessor") {
            if (!p.atLineStart) {
                p.newline();
            }
            maybeBlankLine(tok);
            const saved = p.indent;
            p.indent = 0;
            p.text(tok.value.trim());
            p.indent = saved;
            p.newline();
            lastEmitted = tok;
            i++;
            return;
        }

        if (tok.type === "perl") {
            if (!p.atLineStart) {
                p.newline();
            }
            p.text(tok.value);
            if (!p.atLineStart) {
                p.newline();
            }
            lastEmitted = tok;
            i++;
            return;
        }

        if (tok.value === "#" && tokens[i + 1] && tokens[i + 1].value === "(") {
            emitParamList();
            return;
        }

        if (tok.value === "{") {
            if (!emitOpenBrace(i)) {
                p.text("{");
                lastEmitted = tok;
                i++;
            }
            return;
        }

        if (tok.value === "}") {
            emitCloseBrace();
            return;
        }

        if (tok.value === ";") {
            emitSemicolon();
            return;
        }

        if (tok.type === "string") {
            maybeBlankLine(tok);
            emitString(tok);
            i++;
            return;
        }

        if (tok.type === "ident" || tok.type === "number" || tok.type === "macro") {
            emitIdentLike(tok);
            i++;
            return;
        }

        if (tok.type === "punct") {
            emitPunct(tok);
            i++;
            return;
        }

        p.text(tok.value);
        lastEmitted = tok;
        i++;
    }

    while (i < tokens.length) {
        formatOne();
    }
    if (!p.atLineStart) {
        p.newline();
    }

    let formatted = p.result();
    if (eol !== "\n") {
        formatted = formatted.replace(/\n/g, eol);
    }
    return formatted;
}

module.exports = {
    formatSystemRdl,
    detectEol
};
