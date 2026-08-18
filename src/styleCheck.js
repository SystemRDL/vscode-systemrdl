"use strict";

const {
    tokenize,
    matchingIndex,
    COMPONENT_KEYWORDS,
    TYPE_KEYWORDS
} = require("./tokenizer");
const { formatSystemRdl } = require("./formatter");

const ACCESS_AND_LITERALS = new Set([
    "na", "rw", "wr", "r", "w", "rw1", "w1",
    "rclr", "rset", "ruser",
    "woset", "woclr", "wot", "wzs", "wzc", "wzt", "wclr", "wset", "wuser",
    "compact", "regalign", "fullalign",
    "hw", "sw",
    "true", "false",
    "default", "posedge", "negedge", "bothedge", "level", "nonsticky",
    "alias", "abstract", "this", "external", "internal", "inside"
]);

/**
 * @typedef {object} StyleIssue
 * @property {number} line
 * @property {number} col
 * @property {number} endLine
 * @property {number} endCol
 * @property {"warning" | "information"} severity
 * @property {string} message
 * @property {string} code
 */

/**
 * @param {import("./tokenizer").Token} tok
 * @param {string} message
 * @param {string} code
 * @param {"warning" | "information"} [severity]
 * @returns {StyleIssue}
 */
function issue(tok, message, code, severity) {
    return {
        line: tok.line,
        col: tok.col,
        endLine: tok.endLine,
        endCol: tok.endCol,
        severity: severity || "warning",
        message,
        code
    };
}

/**
 * @param {string} name
 */
function isLowercaseName(name) {
    return name === name.toLowerCase();
}

/**
 * @param {string} name
 */
function isUppercaseName(name) {
    return name === name.toUpperCase();
}

/**
 * @param {import("./tokenizer").Token[]} tokens
 * @param {number} openIndex
 */
function instanceNameAfterBrace(tokens, openIndex) {
    const close = matchingIndex(tokens, openIndex);
    if (close < 0) {
        return null;
    }
    let j = close + 1;
    while (j < tokens.length && tokens[j].type === "comment") {
        j++;
    }
    if (j < tokens.length && tokens[j].type === "ident" && !COMPONENT_KEYWORDS.has(tokens[j].value)) {
        return tokens[j];
    }
    return null;
}

/**
 * @param {import("./tokenizer").Token[]} tokens
 * @param {number} openIndex
 */
function typeNameBeforeBrace(tokens, openIndex) {
    let j = openIndex - 1;
    while (j >= 0 && tokens[j].type === "comment") {
        j--;
    }
    if (j >= 0 && tokens[j].value === ")") {
        let depth = 0;
        for (; j >= 0; j--) {
            if (tokens[j].type !== "punct") {
                continue;
            }
            if (tokens[j].value === ")") {
                depth++;
            } else if (tokens[j].value === "(") {
                depth--;
                if (depth === 0) {
                    j--;
                    break;
                }
            }
        }
        while (j >= 0 && tokens[j].type === "comment") {
            j--;
        }
        if (j >= 0 && tokens[j].value === "#") {
            j--;
        }
        while (j >= 0 && tokens[j].type === "comment") {
            j--;
        }
    }
    if (j < 0 || tokens[j].type !== "ident") {
        return null;
    }
    const nameTok = tokens[j];
    j--;
    while (j >= 0 && tokens[j].type === "comment") {
        j--;
    }
    if (j >= 0 && tokens[j].type === "ident" && COMPONENT_KEYWORDS.has(tokens[j].value)) {
        return nameTok;
    }
    return null;
}

/**
 * @param {string} text
 * @param {object} [options]
 * @returns {StyleIssue[]}
 */
function checkStyle(text, options) {
    options = options || {};
    const checkNames = options.checkNames !== false;
    const checkPrefixes = options.checkPrefixes !== false;
    const checkFormatting = options.checkFormatting !== false;

    const tokens = tokenize(text);
    /** @type {StyleIssue[]} */
    const issues = [];

    if (checkFormatting) {
        for (let i = 0; i < tokens.length; i++) {
            const tok = tokens[i];
            if (tok.tabsBefore) {
                issues.push(issue(tok, "Use 4 spaces for indentation, not tabs.", "indent-tabs"));
            }

            if (tok.value === "{" && tok.newlinesBefore > 0 && prevNonComment(tokens, i)) {
                issues.push(issue(tok, "Opening brace '{' should be on the same line as the statement it belongs to.", "brace-same-line"));
            }

            if (tok.value === "}" ) {
                const next = nextNonComment(tokens, i);
                if (next && next.type === "ident" && !COMPONENT_KEYWORDS.has(next.value) && next.newlinesBefore > 0) {
                    issues.push(issue(next, "Instance name should be on the same line as the closing brace.", "brace-instance-line"));
                }
                if (next && next.type === "ident" && next.newlinesBefore === 0 && next.start === tok.end) {
                    issues.push(issue(next, "Add a space after '}' unless the next token is ';'.", "brace-space-after"));
                }
            }

            if (tok.value === "{" ) {
                const prev = prevNonComment(tokens, i);
                if (prev && prev.type === "ident" && tok.start === prev.end) {
                    issues.push(issue(tok, "Add a space before '{'.", "brace-space-before"));
                }
            }

            if (tok.type === "punct" && tok.value === "=") {
                const prev = tokens[i - 1];
                const next = tokens[i + 1];
                const missingBefore = prev && prev.end === tok.start && prev.type !== "comment";
                const missingAfter = next && next.start === tok.end && next.type !== "comment";
                if (missingBefore || missingAfter) {
                    issues.push(issue(tok, "Put spaces on both sides of assignment and expression operators.", "operator-space"));
                }
            }

            if (tok.value === ";" && tok.line !== undefined) {
                if (sameLineHasExtraProperty(tokens, i)) {
                    issues.push(issue(tok, "Keep each property assignment on its own line (sw and hw may share a line).", "one-property-per-line"));
                }
            }

            if (
                (i === 0 || tok.line !== tokens[i - 1].endLine) &&
                tok.type !== "string" &&
                tok.type !== "comment" &&
                tok.type !== "perl" &&
                tok.type !== "preprocessor" &&
                tok.col % 4 !== 0
            ) {
                issues.push(issue(tok, "Indentation should be a multiple of 4 spaces.", "indent-width"));
            }
        }
    }

    if (checkNames) {
        collectNameIssues(tokens, issues);
        collectParamAndMacroIssues(tokens, issues);
    }

    if (checkPrefixes) {
        collectPrefixIssues(tokens, issues);
    }

    return dedupeIssues(issues);
}

/**
 * @param {import("./tokenizer").Token[]} tokens
 * @param {number} index
 */
function prevNonComment(tokens, index) {
    for (let i = index - 1; i >= 0; i--) {
        if (tokens[i].type !== "comment") {
            return tokens[i];
        }
    }
    return null;
}

/**
 * @param {import("./tokenizer").Token[]} tokens
 * @param {number} index
 */
function nextNonComment(tokens, index) {
    for (let i = index + 1; i < tokens.length; i++) {
        if (tokens[i].type !== "comment") {
            return tokens[i];
        }
    }
    return null;
}

/**
 * @param {import("./tokenizer").Token[]} tokens
 * @param {number} semiIndex
 * @param {boolean} stackSwHw
 */
function sameLineHasExtraProperty(tokens, semiIndex) {
    const semi = tokens[semiIndex];
    for (let i = semiIndex + 1; i < tokens.length; i++) {
        if (tokens[i].type === "comment" && tokens[i].line !== semi.line) {
            return false;
        }
        if (tokens[i].value === "{" || tokens[i].value === "}") {
            return false;
        }
        if (tokens[i].value === ";" && tokens[i].line === semi.line) {
            const left = propertyNameBefore(tokens, semiIndex);
            const right = propertyNameBefore(tokens, i);
            const swHw = left && right && ((left === "sw" && right === "hw") || (left === "hw" && right === "sw"));
            if (swHw) {
                const third = (() => {
                    for (let k = i + 1; k < tokens.length; k++) {
                        if (tokens[k].value === ";" && tokens[k].line === semi.line) {
                            return true;
                        }
                        if (tokens[k].line !== semi.line) {
                            return false;
                        }
                    }
                    return false;
                })();
                return third;
            }
            return true;
        }
        if (tokens[i].line !== semi.line) {
            return false;
        }
    }
    return false;
}

/**
 * @param {import("./tokenizer").Token[]} tokens
 * @param {number} semiIndex
 */
function propertyNameBefore(tokens, semiIndex) {
    const sig = [];
    for (let i = semiIndex - 1; i >= 0; i--) {
        const tok = tokens[i];
        if (tok.value === ";" || tok.value === "{" || tok.value === "}") {
            break;
        }
        if (tok.type === "comment") {
            continue;
        }
        sig.push(tok);
    }
    sig.reverse();
    if (!sig.length) {
        return null;
    }
    let idx = 0;
    if (sig[0].value === "default") {
        idx = 1;
    }
    if (idx < sig.length && sig[idx].type === "ident") {
        return sig[idx].value;
    }
    return null;
}

/**
 * @param {import("./tokenizer").Token[]} tokens
 * @param {StyleIssue[]} issues
 */
function collectNameIssues(tokens, issues) {
    for (let i = 0; i < tokens.length; i++) {
        const tok = tokens[i];
        if (tok.type !== "ident" || !COMPONENT_KEYWORDS.has(tok.value)) {
            continue;
        }
        const next = nextNonComment(tokens, i);
        if (!next || next.type !== "ident") {
            continue;
        }
        const after = nextNonComment(tokens, indexOfToken(tokens, next));
        if (after && (after.value === "{" || after.value === "#")) {
            if (!isLowercaseName(next.value) && !ACCESS_AND_LITERALS.has(next.value)) {
                issues.push(issue(
                    next,
                    `Component type name '${next.value}' should be lowercase.`,
                    "name-lowercase",
                    "information"
                ));
            }
        }
    }

    for (let i = 0; i < tokens.length; i++) {
        if (tokens[i].value !== "}") {
            continue;
        }
        const inst = nextNonComment(tokens, i);
        if (inst && inst.type === "ident" && !COMPONENT_KEYWORDS.has(inst.value) && !ACCESS_AND_LITERALS.has(inst.value)) {
            if (!isLowercaseName(inst.value)) {
                issues.push(issue(
                    inst,
                    `Instance name '${inst.value}' should be lowercase.`,
                    "name-lowercase",
                    "information"
                ));
            }
        }
    }
}

/**
 * @param {import("./tokenizer").Token[]} tokens
 * @param {import("./tokenizer").Token} tok
 */
function indexOfToken(tokens, tok) {
    return tokens.indexOf(tok);
}

/**
 * @param {import("./tokenizer").Token[]} tokens
 * @param {StyleIssue[]} issues
 */
function collectParamAndMacroIssues(tokens, issues) {
    for (let i = 0; i < tokens.length; i++) {
        if (tokens[i].type === "macro") {
            const name = tokens[i].value.replace(/^`/, "");
            if (name && !isUppercaseName(name)) {
                issues.push(issue(
                    tokens[i],
                    `Verilog-style macro '${name}' should be uppercase.`,
                    "name-uppercase",
                    "information"
                ));
            }
        }
        if (tokens[i].type === "preprocessor") {
            const match = tokens[i].value.match(/^`\s*define\s+(\w+)/);
            if (match && !isUppercaseName(match[1])) {
                issues.push(issue(
                    tokens[i],
                    `Verilog-style macro '${match[1]}' should be uppercase.`,
                    "name-uppercase",
                    "information"
                ));
            }
        }
        if (tokens[i].value === "#" && tokens[i + 1] && tokens[i + 1].value === "(") {
            const close = matchingIndex(tokens, i + 1);
            if (close < 0) {
                continue;
            }
            collectParamsInList(tokens, i + 2, close, issues);
        }
    }
}

/**
 * @param {import("./tokenizer").Token[]} tokens
 * @param {number} from
 * @param {number} to
 * @param {StyleIssue[]} issues
 */
function collectParamsInList(tokens, from, to, issues) {
    for (let i = from; i < to; i++) {
        const tok = tokens[i];
        if (tok.value === "." && tokens[i + 1] && tokens[i + 1].type === "ident") {
            const name = tokens[i + 1];
            if (!isUppercaseName(name.value)) {
                issues.push(issue(
                    name,
                    `Parameter '${name.value}' should be uppercase.`,
                    "name-uppercase",
                    "information"
                ));
            }
            continue;
        }
        if (tok.type === "ident" && tokens[i + 1] && tokens[i + 1].value === "=") {
            const prev = prevNonComment(tokens, i);
            if (prev && (TYPE_KEYWORDS.has(prev.value) || prev.value === "unsigned" || prev.type === "ident")) {
                if (!isUppercaseName(tok.value) && !TYPE_KEYWORDS.has(tok.value)) {
                    issues.push(issue(
                        tok,
                        `Parameter '${tok.value}' should be uppercase.`,
                        "name-uppercase",
                        "information"
                    ));
                }
            }
        }
    }
}

/**
 * @param {import("./tokenizer").Token[]} tokens
 * @param {StyleIssue[]} issues
 */
function collectPrefixIssues(tokens, issues) {
    /** @type {{names: string[]}[]} */
    const stack = [{ names: [] }];

    for (let i = 0; i < tokens.length; i++) {
        const tok = tokens[i];
        if (tok.value === "{") {
            const typeName = typeNameBeforeBrace(tokens, i);
            const inst = instanceNameAfterBrace(tokens, i);
            const names = [];
            if (typeName) {
                names.push(typeName.value);
            }
            if (inst) {
                names.push(inst.value);
            }
            const parent = stack[stack.length - 1];
            names.push(...parent.names);
            stack.push({ names: unique(names) });
            continue;
        }
        if (tok.value === "}") {
            if (stack.length > 1) {
                stack.pop();
            }
            const inst = nextNonComment(tokens, i);
            if (inst && inst.type === "ident" && !COMPONENT_KEYWORDS.has(inst.value)) {
                warnPrefix(inst, stack[stack.length - 1].names, issues);
            }
        }
    }
}

/**
 * @param {import("./tokenizer").Token} inst
 * @param {string[]} parentNames
 * @param {StyleIssue[]} issues
 */
function warnPrefix(inst, parentNames, issues) {
    for (const parent of parentNames) {
        if (parent.length >= 2 && inst.value !== parent && inst.value.startsWith(parent + "_")) {
            issues.push(issue(
                inst,
                `Avoid repeating parent name '${parent}' as a prefix; SystemRDL names are already hierarchical.`,
                "unnecessary-prefix",
                "information"
            ));
            return;
        }
    }
}

/**
 * @param {string[]} items
 */
function unique(items) {
    return items.filter((v, i, a) => a.indexOf(v) === i);
}

/**
 * @param {StyleIssue[]} issues
 */
function dedupeIssues(issues) {
    const seen = new Set();
    const out = [];
    for (const item of issues) {
        const key = `${item.line}:${item.col}:${item.code}:${item.message}`;
        if (seen.has(key)) {
            continue;
        }
        seen.add(key);
        out.push(item);
    }
    return out;
}

/**
 * Returns true when formatting would change the document.
 * @param {string} text
 * @param {object} [options]
 */
function needsFormat(text, options) {
    return formatSystemRdl(text, options) !== text;
}

module.exports = {
    checkStyle,
    needsFormat
};
