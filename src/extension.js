"use strict";

const vscode = require("vscode");
const { formatSystemRdl } = require("./formatter");
const { checkStyle } = require("./styleCheck");

/** @param {vscode.ExtensionContext} context */
function activate(context) {
    const diagnostics = vscode.languages.createDiagnosticCollection("systemrdl");
    context.subscriptions.push(diagnostics);

    const formattingProvider = {
        /**
         * @param {vscode.TextDocument} document
         * @returns {vscode.TextEdit[]}
         */
        provideDocumentFormattingEdits(document) {
            const options = getFormatOptions(document);
            const text = document.getText();
            const formatted = formatSystemRdl(text, options);
            if (formatted === text) {
                return [];
            }
            const lastLine = document.lineCount - 1;
            const lastChar = document.lineAt(lastLine).text.length;
            return [vscode.TextEdit.replace(new vscode.Range(0, 0, lastLine, lastChar), formatted)];
        }
    };

    context.subscriptions.push(
        vscode.languages.registerDocumentFormattingEditProvider("systemrdl", formattingProvider)
    );

    /** @type {NodeJS.Timeout | undefined} */
    let debounceTimer;
    /** @param {vscode.TextDocument} document */
    function scheduleCheck(document) {
        if (document.languageId !== "systemrdl") {
            return;
        }
        if (debounceTimer) {
            clearTimeout(debounceTimer);
        }
        debounceTimer = setTimeout(() => {
            refreshDiagnostics(document, diagnostics);
        }, 400);
    }

    context.subscriptions.push(
        vscode.workspace.onDidOpenTextDocument((doc) => scheduleCheck(doc)),
        vscode.workspace.onDidChangeTextDocument((e) => scheduleCheck(e.document)),
        vscode.workspace.onDidSaveTextDocument((doc) => scheduleCheck(doc)),
        vscode.workspace.onDidCloseTextDocument((doc) => diagnostics.delete(doc.uri)),
        vscode.workspace.onDidChangeConfiguration((e) => {
            if (e.affectsConfiguration("systemrdl")) {
                vscode.workspace.textDocuments.forEach((doc) => scheduleCheck(doc));
            }
        })
    );

    vscode.workspace.textDocuments.forEach((doc) => scheduleCheck(doc));
}

/**
 * @param {vscode.TextDocument} document
 */
function getFormatOptions(document) {
    const cfg = vscode.workspace.getConfiguration("systemrdl", document.uri);
    return {
        indentSize: 4,
        stackSwHw: cfg.get("format.stackSwHw", false),
        wrapColumn: cfg.get("format.wrapColumn", 100),
        wrapDescriptions: cfg.get("format.wrapDescriptions", true),
        eol: document.eol === vscode.EndOfLine.CRLF ? "\r\n" : "\n"
    };
}

/**
 * @param {vscode.TextDocument} document
 * @param {vscode.DiagnosticCollection} collection
 */
function refreshDiagnostics(document, collection) {
    if (document.languageId !== "systemrdl") {
        return;
    }
    const cfg = vscode.workspace.getConfiguration("systemrdl", document.uri);
    if (!cfg.get("style.check", true)) {
        collection.delete(document.uri);
        return;
    }
    const issues = checkStyle(document.getText(), {
        stackSwHw: cfg.get("format.stackSwHw", false),
        checkNames: cfg.get("style.checkNames", true),
        checkPrefixes: cfg.get("style.checkPrefixes", true),
        checkFormatting: cfg.get("style.checkFormatting", true)
    });
    const diags = issues.map((item) => {
        const range = new vscode.Range(item.line, item.col, item.endLine, item.endCol);
        const severity = item.severity === "information"
            ? vscode.DiagnosticSeverity.Information
            : vscode.DiagnosticSeverity.Warning;
        const diag = new vscode.Diagnostic(range, item.message, severity);
        diag.source = "PeakRDL style";
        diag.code = item.code;
        return diag;
    });
    collection.set(document.uri, diags);
}

function deactivate() {}

module.exports = {
    activate,
    deactivate
};
