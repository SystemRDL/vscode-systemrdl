"use strict";

const COMPONENT_KEYWORDS = new Set([
    "addrmap",
    "regfile",
    "reg",
    "field",
    "mem",
    "signal",
    "enum",
    "struct",
    "property",
    "constraint"
]);

const TYPE_KEYWORDS = new Set([
    "accesstype",
    "addressingtype",
    "onreadtype",
    "onwritetype",
    "bit",
    "longint",
    "string",
    "boolean",
    "unsigned",
    "number"
]);

const PREPROCESSOR_DIRECTIVES = new Set([
    "include",
    "define",
    "undef",
    "ifdef",
    "ifndef",
    "elsif",
    "else",
    "endif",
    "line"
]);

const TWO_CHAR_OPS = new Set([
    "<<",
    ">>",
    "<=",
    ">=",
    "==",
    "!=",
    "&&",
    "||",
    "+=",
    "&=",
    "->"
]);

const NUMBER_RE = /^(?:[0-9]+'[bB][01_]+|[0-9]+'[dD][0-9_]+|[0-9]+'[hH][0-9a-fA-F_]+|0[xX][0-9a-fA-F_]+|[0-9][0-9_]*)/;

/**
 * @typedef {object} Token
 * @property {string} type
 * @property {string} value
 * @property {number} line 0-based
 * @property {number} col 0-based
 * @property {number} endLine
 * @property {number} endCol
 * @property {number} start
 * @property {number} end
 * @property {number} newlinesBefore
 * @property {boolean} tabsBefore
 */

/**
 * @param {string} text
 * @returns {Token[]}
 */
function tokenize(text) {
    const tokens = [];
    let i = 0;
    let line = 0;
    let col = 0;
    const n = text.length;

    function advance(count) {
        for (let k = 0; k < count; k++) {
            if (text[i] === "\n") {
                line++;
                col = 0;
            } else if (text[i] !== "\r") {
                col++;
            }
            i++;
        }
    }

    while (i < n) {
        let newlinesBefore = 0;
        let tabsBefore = false;
        while (i < n && (text[i] === " " || text[i] === "\t" || text[i] === "\n" || text[i] === "\r")) {
            if (text[i] === "\n") {
                newlinesBefore++;
            } else if (text[i] === "\t") {
                tabsBefore = true;
            }
            advance(1);
        }
        if (i >= n) {
            break;
        }

        const start = i;
        const startLine = line;
        const startCol = col;

        /** @param {string} type @param {string} value */
        function push(type, value) {
            tokens.push({
                type,
                value,
                line: startLine,
                col: startCol,
                endLine: line,
                endCol: col,
                start,
                end: i,
                newlinesBefore,
                tabsBefore
            });
        }

        const ch = text[i];

        if (ch === "/" && text[i + 1] === "/") {
            while (i < n && text[i] !== "\n") {
                advance(1);
            }
            push("comment", text.slice(start, i).replace(/[ \t]+$/, ""));
            continue;
        }

        if (ch === "/" && text[i + 1] === "*") {
            advance(2);
            while (i < n && !(text[i] === "*" && text[i + 1] === "/")) {
                advance(1);
            }
            if (i < n) {
                advance(2);
            }
            push("comment", text.slice(start, i));
            continue;
        }

        if (ch === "<" && text[i + 1] === "%") {
            advance(2);
            while (i < n && !(text[i] === "%" && text[i + 1] === ">")) {
                advance(1);
            }
            if (i < n) {
                advance(2);
            }
            push("perl", text.slice(start, i));
            continue;
        }

        if (ch === '"') {
            advance(1);
            while (i < n && text[i] !== '"') {
                if (text[i] === "\\" && i + 1 < n) {
                    advance(2);
                } else {
                    advance(1);
                }
            }
            if (i < n) {
                advance(1);
            }
            push("string", text.slice(start, i));
            continue;
        }

        if (ch === "`") {
            let j = i + 1;
            while (j < n && (text[j] === " " || text[j] === "\t")) {
                j++;
            }
            let ident = "";
            while (j < n && /[A-Za-z_]/.test(text[j])) {
                ident += text[j];
                j++;
            }
            while (j < n && /[A-Za-z0-9_]/.test(text[j])) {
                ident += text[j];
                j++;
            }
            const directive = ident.toLowerCase();
            if (PREPROCESSOR_DIRECTIVES.has(directive)) {
                while (i < n) {
                    if (text[i] === "\\" && text[i + 1] === "\n") {
                        advance(2);
                        continue;
                    }
                    if (text[i] === "\\" && text[i + 1] === "\r" && text[i + 2] === "\n") {
                        advance(3);
                        continue;
                    }
                    if (text[i] === "\n") {
                        break;
                    }
                    advance(1);
                }
                push("preprocessor", text.slice(start, i).replace(/[ \t]+$/, ""));
                continue;
            }
            advance(j - i);
            push("macro", text.slice(start, i).replace(/\s+/g, ""));
            continue;
        }

        const rest = text.slice(i);
        const num = rest.match(NUMBER_RE);
        if (num) {
            advance(num[0].length);
            push("number", num[0]);
            continue;
        }

        if (/[A-Za-z_]/.test(ch)) {
            let j = i + 1;
            while (j < n && /[A-Za-z0-9_]/.test(text[j])) {
                j++;
            }
            advance(j - i);
            push("ident", text.slice(start, i));
            continue;
        }

        const two = text.slice(i, i + 2);
        if (TWO_CHAR_OPS.has(two)) {
            advance(2);
            push("punct", two);
            continue;
        }

        if (two === "::") {
            advance(2);
            push("punct", "::");
            continue;
        }

        advance(1);
        push("punct", ch);
    }

    return tokens;
}

/**
 * @param {Token[]} tokens
 * @param {number} openIndex
 * @returns {number}
 */
function matchingIndex(tokens, openIndex) {
    const open = tokens[openIndex].value;
    const closeMap = { "{": "}", "(": ")", "[": "]" };
    const close = closeMap[open];
    if (!close) {
        return -1;
    }
    let depth = 0;
    for (let i = openIndex; i < tokens.length; i++) {
        const tok = tokens[i];
        if (tok.type !== "punct") {
            continue;
        }
        if (tok.value === open) {
            depth++;
        } else if (tok.value === close) {
            depth--;
            if (depth === 0) {
                return i;
            }
        }
    }
    return -1;
}

module.exports = {
    tokenize,
    matchingIndex,
    COMPONENT_KEYWORDS,
    TYPE_KEYWORDS,
    PREPROCESSOR_DIRECTIVES
};
