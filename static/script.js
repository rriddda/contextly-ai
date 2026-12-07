/* ==========================================================================
   Knowledge AI — Frontend logic
   Talks to the FastAPI backend:
     POST /upload  multipart/form-data, field "file"
                   -> { message, filename, document_id, total_chunks }
     POST /ask     JSON { question, document_id }
                   -> { answer, source_pages }
   ========================================================================== */

"use strict";

/* ---------- Copy & configuration ---------- */

const GREETING_TEXT =
    "Hi! I'm your document assistant. Upload a PDF and I'll help you understand it, " +
    "find information and answer your questions. What would you like to explore?";

const UPLOAD_SUCCESS_TEXT =
    "I've received your document! I've processed it and I'm ready to help. What would you like to know?";

const SUGGESTED_QUESTIONS = [
    "Summarise this document",
    "What are the key points?",
    "Explain this document simply",
    "Find important information",
];

const STORAGE_KEY = "knowledge-ai:document";

/* ---------- DOM references ---------- */

const dom = {
    app: document.getElementById("app"),
    sidebar: document.getElementById("sidebar"),
    sidebarBackdrop: document.getElementById("sidebar-backdrop"),
    sidebarClose: document.getElementById("sidebar-close"),
    menuButton: document.getElementById("menu-button"),
    newChatButton: document.getElementById("new-chat-button"),
    uploadButton: document.getElementById("upload-button"),
    clearChatButton: document.getElementById("clear-chat-button"),
    documentCard: document.getElementById("document-card"),
    assistantStatus: document.getElementById("assistant-status"),
    chatScroll: document.getElementById("chat-scroll"),
    chatLog: document.getElementById("chat-log"),
    composerForm: document.getElementById("composer-form"),
    questionInput: document.getElementById("question-input"),
    sendButton: document.getElementById("send-button"),
    fileInput: document.getElementById("pdf-input"),
    dropOverlay: document.getElementById("drop-overlay"),
    toastRegion: document.getElementById("toast-region"),
};

/* ---------- Application state ---------- */

const state = {
    document: null,          // { id, filename, totalChunks, size, uploadedAt }
    isUploading: false,
    isAsking: false,
    hasInteracted: false,    // true once the user has asked or uploaded in this chat
    conversationId: 0,       // bumped on reset so late responses are ignored
    askController: null,     // AbortController for the in-flight /ask request
    uploadRequest: null,     // XMLHttpRequest for the in-flight /upload request
};


/* ==========================================================================
   Small helpers
   ========================================================================== */

/** Create an element with an optional class name and text content. */
function createElement(tag, className, text) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text !== undefined) element.textContent = text;
    return element;
}

/** Create an inline SVG icon that references the sprite in index.html. */
function createIcon(name) {
    const svgNS = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(svgNS, "svg");
    svg.setAttribute("class", "icon");
    svg.setAttribute("aria-hidden", "true");
    const use = document.createElementNS(svgNS, "use");
    use.setAttribute("href", `#icon-${name}`);
    svg.appendChild(use);
    return svg;
}

function createAvatar() {
    const avatar = createElement("span", "avatar", "K");
    avatar.setAttribute("aria-hidden", "true");
    return avatar;
}

function escapeHtml(text) {
    return text
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
}

function formatBytes(bytes) {
    if (!bytes && bytes !== 0) return "";
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatTime(date) {
    return date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

function formatUploadedAt(isoString) {
    const date = new Date(isoString);
    if (Number.isNaN(date.getTime())) return "";
    const isToday = date.toDateString() === new Date().toDateString();
    return isToday
        ? `Today, ${formatTime(date)}`
        : date.toLocaleDateString([], { day: "numeric", month: "short" });
}

function pluralize(count, word) {
    return `${count} ${word}${count === 1 ? "" : "s"}`;
}

/**
 * Convert the model's plain-text / light-markdown answer into safe HTML.
 * Text is escaped first, so only the tags produced here can appear.
 * Supports paragraphs, headings, bullet + numbered lists, **bold**, *italic*, `code`.
 */
function renderMarkdown(text) {
    const lines = escapeHtml(String(text).trim()).split(/\r?\n/);
    let html = "";
    let paragraph = [];
    let listType = null;

    const inline = (value) => value
        .replace(/`([^`]+)`/g, "<code>$1</code>")
        .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
        .replace(/(^|[\s(])\*(?!\s)([^*]+?)\*(?=[\s).,;:!?]|$)/g, "$1<em>$2</em>");

    const flushParagraph = () => {
        if (paragraph.length) {
            html += `<p>${inline(paragraph.join("<br>"))}</p>`;
            paragraph = [];
        }
    };

    const closeList = () => {
        if (listType) {
            html += `</${listType}>`;
            listType = null;
        }
    };

    const openList = (type) => {
        flushParagraph();
        if (listType !== type) {
            closeList();
            html += `<${type}>`;
            listType = type;
        }
    };

    for (const rawLine of lines) {
        const line = rawLine.trim();
        let match;

        if (!line) {
            // Blank lines end paragraphs but keep lists open, so numbered
            // items separated by blank lines stay in one list.
            flushParagraph();
            continue;
        }

        if ((match = line.match(/^#{1,6}\s+(.+)$/))) {
            flushParagraph();
            closeList();
            html += `<h4>${inline(match[1])}</h4>`;
        } else if ((match = line.match(/^[-*+•]\s+(.+)$/))) {
            openList("ul");
            html += `<li>${inline(match[1])}</li>`;
        } else if ((match = line.match(/^(\d+)[.)]\s+(.+)$/))) {
            openList("ol");
            html += `<li value="${match[1]}">${inline(match[2])}</li>`;
        } else {
            closeList();
            paragraph.push(line);
        }
    }

    flushParagraph();
    closeList();
    return html;
}

/** Scroll the conversation to the newest message. */
function scrollToBottom() {
    requestAnimationFrame(() => {
        dom.chatScroll.scrollTop = dom.chatScroll.scrollHeight;
    });
}

/** Show a short, non-blocking notification at the top of the screen. */
function showToast(message, type = "info") {
    const toast = createElement("div", `toast${type === "error" ? " is-error" : ""}`);
    toast.setAttribute("role", type === "error" ? "alert" : "status");
    toast.append(createIcon(type === "error" ? "alert" : "check"), createElement("span", "", message));
    dom.toastRegion.appendChild(toast);

    setTimeout(() => {
        toast.classList.add("is-leaving");
        toast.addEventListener("animationend", () => toast.remove(), { once: true });
    }, 4200);
}

async function copyToClipboard(text) {
    try {
        await navigator.clipboard.writeText(text);
        return true;
    } catch {
        // Fallback for browsers that block the async clipboard API
        const helper = createElement("textarea");
        helper.value = text;
        helper.style.position = "fixed";
        helper.style.opacity = "0";
        document.body.appendChild(helper);
        helper.select();
        const ok = document.execCommand("copy");
        helper.remove();
        return ok;
    }
}


/* ==========================================================================
   API layer
   ========================================================================== */

/** Error with a user-friendly message. */
class ApiError extends Error {
    constructor(message, status = 0) {
        super(message);
        this.status = status;
    }
}

/** Parse a response body as JSON without throwing on HTML/text bodies. */
function parseBody(text) {
    try {
        return JSON.parse(text);
    } catch {
        return null;
    }
}

/** Pull FastAPI's "detail" out of an error body (string or validation list). */
function extractDetail(body) {
    if (!body || body.detail === undefined) return "";
    if (typeof body.detail === "string") return body.detail;
    if (Array.isArray(body.detail) && body.detail[0]?.msg) return body.detail[0].msg;
    return "";
}

/**
 * POST /upload with real upload progress.
 * XMLHttpRequest is used instead of fetch because fetch can't report upload progress.
 */
function uploadPdfRequest(file, { onProgress, onUploaded }) {
    return new Promise((resolve, reject) => {
        const request = new XMLHttpRequest();
        state.uploadRequest = request;

        const formData = new FormData();
        formData.append("file", file);

        request.open("POST", "/upload");

        request.upload.addEventListener("progress", (event) => {
            if (event.lengthComputable) onProgress(event.loaded / event.total);
        });

        // Bytes are on the server; it is now extracting text and embedding.
        request.upload.addEventListener("load", onUploaded);

        request.addEventListener("load", () => {
            const body = parseBody(request.responseText);

            if (request.status >= 200 && request.status < 300 && body?.document_id) {
                resolve(body);
                return;
            }

            const detail = extractDetail(body);
            let message = detail || "The server couldn't process this file.";

            if (/no readable text/i.test(detail)) {
                message = "I couldn't find any readable text in this PDF. It may be a scanned image — try a PDF with selectable text.";
            } else if (request.status >= 500) {
                message = "Something went wrong on the server while processing this PDF. Check the FastAPI terminal for details.";
            } else if (request.status >= 200 && request.status < 300) {
                message = "The server responded, but without a document ID. Please try uploading again.";
            }

            reject(new ApiError(message, request.status));
        });

        request.addEventListener("error", () =>
            reject(new ApiError("I can't reach the server. Make sure the FastAPI app is running, then try again."))
        );

        request.addEventListener("abort", () => reject(new ApiError("Upload cancelled.", -1)));

        request.send(formData);
    });
}

/** POST /ask — returns { answer, source_pages }. */
async function askRequest(question, documentId, signal) {
    let response;

    try {
        response = await fetch("/ask", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ question, document_id: documentId }),
            signal,
        });
    } catch (error) {
        if (error.name === "AbortError") throw error;
        throw new ApiError("I can't reach the server. Make sure the FastAPI app is running, then try again.");
    }

    const body = parseBody(await response.text());

    if (!response.ok) {
        const detail = extractDetail(body);
        if (response.status >= 500) {
            throw new ApiError(
                "I couldn't generate an answer. Make sure Ollama is running and the llama3.2:1b model is installed, then try again.",
                response.status
            );
        }
        throw new ApiError(detail || `The request failed (status ${response.status}).`, response.status);
    }

    if (!body || typeof body.answer !== "string") {
        throw new ApiError("The server sent back a response I couldn't read.", response.status);
    }

    return {
        answer: body.answer,
        sourcePages: Array.isArray(body.source_pages) ? body.source_pages : [],
    };
}


/* ==========================================================================
   Document persistence (so a page refresh keeps the active document)
   ========================================================================== */

function saveDocument(doc) {
    try {
        if (doc) localStorage.setItem(STORAGE_KEY, JSON.stringify(doc));
        else localStorage.removeItem(STORAGE_KEY);
    } catch {
        /* Storage may be unavailable (private mode) — the app still works. */
    }
}

function loadDocument() {
    try {
        const doc = JSON.parse(localStorage.getItem(STORAGE_KEY));
        return doc && doc.id && doc.filename ? doc : null;
    } catch {
        return null;
    }
}


/* ==========================================================================
   UI: status, sidebar document card, composer
   ========================================================================== */

/** Update the assistant status line in the top bar. */
function renderStatus() {
    let text = "Waiting for a document";
    let mode = "";

    if (state.isUploading) {
        text = "Reading your document…";
        mode = "is-busy";
    } else if (state.isAsking) {
        text = "Thinking…";
        mode = "is-busy";
    } else if (state.document) {
        text = "Ready to answer questions";
        mode = "is-ready";
    }

    dom.assistantStatus.className = `assistant-status ${mode}`;
    dom.assistantStatus.querySelector(".status-text").textContent = text;
}

/**
 * Render the sidebar document card.
 * view: { kind: "empty" } | { kind: "ready" } | { kind: "uploading", file, progress }
 */
function renderDocumentCard(view = { kind: state.document ? "ready" : "empty" }) {
    const card = dom.documentCard;
    card.replaceChildren();
    card.className = "document-card";

    if (view.kind === "empty") {
        card.classList.add("is-empty");
        const icon = createElement("span", "document-empty-icon");
        icon.appendChild(createIcon("file"));
        card.append(icon, createElement("p", "document-empty-text", "No document yet. Upload a PDF to get started."));
        return;
    }

    const isUploading = view.kind === "uploading";
    const filename = isUploading ? view.file.name : state.document.filename;
    const size = isUploading ? view.file.size : state.document.size;

    const head = createElement("div", "document-head");
    const info = createElement("div");
    info.append(
        createElement("p", "document-name", filename),
        createElement("p", "document-meta", formatBytes(size))
    );
    head.append(createElement("span", "document-icon", "PDF"), info);
    card.appendChild(head);

    const stats = createElement("dl", "document-stats");
    const addStat = (label, valueNode) => {
        const row = createElement("div", "document-stat");
        const dd = createElement("dd");
        dd.append(valueNode);
        row.append(createElement("dt", "", label), dd);
        stats.appendChild(row);
    };

    if (isUploading) {
        const processing = view.progress === null;
        const label = processing ? "Processing" : `Uploading ${Math.round(view.progress * 100)}%`;
        addStat("Status", createElement("span", "status-pill is-busy", label));
        card.appendChild(stats);
        card.appendChild(createProgressBar(view.progress));
        return;
    }

    const doc = state.document;
    addStat("Status", createElement("span", "status-pill is-ready", "Ready"));
    addStat("Chunks", document.createTextNode(String(doc.totalChunks)));
    if (doc.uploadedAt) addStat("Uploaded", document.createTextNode(formatUploadedAt(doc.uploadedAt)));

    const idCode = createElement("code", "", doc.id.slice(0, 8));
    idCode.title = doc.id;
    addStat("Document ID", idCode);

    card.appendChild(stats);
}

/** A thin progress bar. progress = 0..1, or null for "indeterminate". */
function createProgressBar(progress) {
    const bar = createElement("div", "progress");
    const fill = createElement("div", "progress-fill");
    bar.appendChild(fill);
    setProgressBar(bar, progress);
    return bar;
}

function setProgressBar(bar, progress) {
    const fill = bar.querySelector(".progress-fill");
    if (progress === null) {
        bar.classList.add("is-indeterminate");
        fill.style.width = "";
    } else {
        bar.classList.remove("is-indeterminate");
        fill.style.width = `${Math.round(progress * 100)}%`;
    }
}

/** Enable/disable controls based on the current state. */
function renderControls() {
    const canAsk = Boolean(state.document) && !state.isAsking && !state.isUploading;
    const hasText = dom.questionInput.value.trim().length > 0;

    dom.questionInput.disabled = !state.document;
    dom.questionInput.placeholder = state.document
        ? `Ask anything about ${state.document.filename}…`
        : "Upload a PDF to start asking questions";

    dom.sendButton.disabled = !canAsk || !hasText;
    dom.sendButton.classList.toggle("is-loading", state.isAsking);
    dom.sendButton.setAttribute("aria-label", state.isAsking ? "Waiting for answer" : "Send question");

    dom.uploadButton.disabled = state.isUploading;
    dom.clearChatButton.disabled = !state.hasInteracted;

    dom.chatLog.querySelectorAll(".suggestion-chip").forEach((chip) => {
        chip.disabled = !canAsk;
    });
}

function renderAll() {
    renderStatus();
    renderControls();
}

/** Grow the textarea with its content, up to the CSS max-height. */
function autoResizeInput() {
    const input = dom.questionInput;
    input.style.height = "auto";
    input.style.height = `${Math.min(input.scrollHeight, 180)}px`;
}


/* ==========================================================================
   UI: conversation building blocks
   ========================================================================== */

/**
 * Append a message row to the chat.
 * role: "assistant" | "user". content: string (plain text) or a Node.
 * Returns { row, body, bubble } so callers can add footers etc.
 */
function addMessage(role, content, { html = false, error = false } = {}) {
    const row = createElement("div", `message message-${role}${error ? " is-error" : ""}`);
    const body = createElement("div", "message-body");

    const author = createElement("p", "message-author", role === "assistant" ? "Knowledge Assistant" : "You");
    const time = createElement("time", "", formatTime(new Date()));
    author.appendChild(time);

    const bubble = createElement("div", "bubble");

    if (content instanceof Node) {
        bubble.appendChild(content);
    } else if (html) {
        bubble.classList.add("rich-text");
        bubble.innerHTML = content; // only ever called with renderMarkdown() output
    } else {
        bubble.textContent = content;
    }

    body.append(author, bubble);
    if (role === "assistant") row.appendChild(createAvatar());
    row.appendChild(body);

    dom.chatLog.appendChild(row);
    scrollToBottom();
    return { row, body, bubble };
}

function addAssistantMessage(markdownText) {
    return addMessage("assistant", renderMarkdown(markdownText), { html: true });
}

/** Assistant answer with source page chips and a copy button. */
function addAnswerMessage(answer, sourcePages) {
    const { body } = addAssistantMessage(answer);
    const footer = createElement("div", "message-footer");

    if (sourcePages.length) {
        footer.appendChild(createElement("span", "sources-label", "Sources"));
        sourcePages.forEach((page) => {
            const chip = createElement("span", "source-chip");
            chip.title = `Retrieved from page ${page} of ${state.document?.filename ?? "the document"}`;
            chip.append(createIcon("page"), document.createTextNode(`Page ${page}`));
            footer.appendChild(chip);
        });
    }

    const copyButton = createElement("button", "message-action");
    copyButton.type = "button";
    copyButton.append(createIcon("copy"), createElement("span", "", "Copy"));
    copyButton.addEventListener("click", async () => {
        const ok = await copyToClipboard(answer);
        copyButton.lastChild.textContent = ok ? "Copied" : "Copy failed";
        setTimeout(() => (copyButton.lastChild.textContent = "Copy"), 1600);
    });
    footer.appendChild(copyButton);

    body.appendChild(footer);
    scrollToBottom();
}

/** Assistant-styled error notice, optionally with a "Try again" action. */
function addErrorMessage(title, message, onRetry) {
    const content = createElement("div");
    const heading = createElement("p", "error-title");
    heading.append(createIcon("alert"), document.createTextNode(title));
    content.append(heading, createElement("p", "", message));

    const { row, body } = addMessage("assistant", content, { error: true });

    if (onRetry) {
        const footer = createElement("div", "message-footer");
        const retry = createElement("button", "message-action");
        retry.type = "button";
        retry.append(createIcon("retry"), createElement("span", "", "Try again"));
        retry.addEventListener("click", () => {
            row.remove();
            onRetry();
        });
        footer.appendChild(retry);
        body.appendChild(footer);
    }
    return row;
}

/** Suggested-question chips, attached under the most recent assistant message. */
function addSuggestions(messageBody) {
    const wrapper = createElement("div", "suggestions");
    SUGGESTED_QUESTIONS.forEach((question) => {
        const chip = createElement("button", "suggestion-chip", question);
        chip.type = "button";
        chip.addEventListener("click", () => {
            wrapper.remove();
            askQuestion(question);
        });
        wrapper.appendChild(chip);
    });
    messageBody.appendChild(wrapper);
    renderControls();
    scrollToBottom();
}

function removeSuggestions() {
    dom.chatLog.querySelectorAll(".suggestions").forEach((element) => element.remove());
}

function showTypingIndicator() {
    const content = createElement("div", "typing");
    const dots = createElement("span", "typing-dots");
    dots.append(createElement("span"), createElement("span"), createElement("span"));
    content.append(dots, createElement("span", "", "Searching your document…"));

    const { row } = addMessage("assistant", content);
    row.classList.add("is-typing");
    return row;
}

/** Welcome hero shown at the top of every fresh conversation. */
function addWelcomeHero() {
    const hero = createElement("section", "welcome");
    const mark = createElement("span", "welcome-mark", "K");
    mark.setAttribute("aria-hidden", "true");

    const title = createElement("h1");
    title.innerHTML = "Your documents, <em>understood</em>.";

    hero.append(
        mark,
        title,
        createElement("p", "", "Upload a PDF and ask anything. Every answer is grounded in your document, with page references.")
    );
    dom.chatLog.appendChild(hero);
}

/** Drag-and-drop upload area shown inside the conversation. */
function addDropzone() {
    const zone = createElement("div", "dropzone");
    zone.setAttribute("role", "button");
    zone.tabIndex = 0;
    zone.setAttribute("aria-label", "Upload a PDF: drop a file here or browse");

    const icon = createElement("span", "dropzone-icon");
    icon.appendChild(createIcon("upload"));

    const browse = createElement("button", "button button-secondary", "Browse files");
    browse.type = "button";
    browse.tabIndex = -1; // the zone itself is the keyboard target

    zone.append(
        icon,
        createElement("p", "dropzone-title", "Drop your PDF here"),
        createElement("p", "dropzone-hint", "PDF files with selectable text work best"),
        browse
    );

    zone.addEventListener("click", openFilePicker);
    zone.addEventListener("keydown", (event) => {
        if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            openFilePicker();
        }
    });

    // Local hover styling; the actual drop is handled by the window listeners.
    zone.addEventListener("dragenter", () => zone.classList.add("is-dragover"));
    zone.addEventListener("dragleave", (event) => {
        if (!zone.contains(event.relatedTarget)) zone.classList.remove("is-dragover");
    });
    zone.addEventListener("drop", () => zone.classList.remove("is-dragover"));

    dom.chatLog.appendChild(zone);
}

function removeDropzone() {
    dom.chatLog.querySelector(".dropzone")?.remove();
}

/**
 * The user's "attachment" message for a PDF upload, with live progress.
 * Returns small methods to update its state.
 */
function addAttachmentMessage(file) {
    const card = createElement("div", "attachment");
    const row = createElement("div", "attachment-row");
    const info = createElement("div", "attachment-info");
    const status = createElement("p", "attachment-status", "Uploading…");
    const progressBar = createProgressBar(0);

    info.append(createElement("p", "attachment-name", file.name), status);
    row.append(createElement("span", "document-icon", "PDF"), info);
    card.append(row, progressBar);

    const message = createElement("div", "message message-user");
    const body = createElement("div", "message-body");
    const author = createElement("p", "message-author", "You");
    author.appendChild(createElement("time", "", formatTime(new Date())));
    body.append(author, card);
    message.appendChild(body);
    dom.chatLog.appendChild(message);
    scrollToBottom();

    return {
        setProgress(fraction) {
            status.textContent = `Uploading… ${Math.round(fraction * 100)}%`;
            setProgressBar(progressBar, fraction);
        },
        setProcessing() {
            status.textContent = "Processing — extracting text and creating embeddings…";
            setProgressBar(progressBar, null);
        },
        setDone(totalChunks) {
            card.classList.add("is-done");
            status.textContent = `${formatBytes(file.size)} · ${pluralize(totalChunks, "chunk")} processed`;
        },
        setError(text) {
            card.classList.add("is-error", "is-done");
            status.textContent = text;
        },
    };
}


/* ==========================================================================
   Conversation flow
   ========================================================================== */

/** Start a fresh conversation: hero, greeting, then a dropzone or "ready" message. */
function startConversation() {
    state.conversationId += 1;
    state.hasInteracted = false;
    dom.chatLog.replaceChildren();

    addWelcomeHero();
    addAssistantMessage(GREETING_TEXT);

    if (state.document) {
        const { body } = addAssistantMessage(
            `**${state.document.filename}** is loaded and ready (${pluralize(state.document.totalChunks, "chunk")}). What would you like to know?`
        );
        addSuggestions(body);
    } else {
        addDropzone();
    }

    renderAll();
}

/** Cancel any in-flight requests (used when the chat is reset). */
function cancelPendingRequests() {
    state.askController?.abort();
    state.askController = null;
    state.isAsking = false;

    if (state.uploadRequest) {
        state.uploadRequest.abort();
        state.uploadRequest = null;
    }
    state.isUploading = false;
}

/** "Clear chat": wipe messages, keep the current document. */
function clearChat() {
    cancelPendingRequests();
    startConversation();
    renderDocumentCard();
    dom.questionInput.focus();
}

/** "New chat": wipe messages and start over without a document. */
function newChat() {
    cancelPendingRequests();
    state.document = null;
    saveDocument(null);
    renderDocumentCard();
    startConversation();
    closeSidebar();
}

/** Validate a file client-side before sending it to /upload. */
function validatePdf(file) {
    if (!file) return "No file was selected.";
    if (!file.name.toLowerCase().endsWith(".pdf")) {
        return `“${file.name}” isn't a PDF. Please choose a file ending in .pdf.`;
    }
    if (file.size === 0) return `“${file.name}” is empty. Please choose another PDF.`;
    return null;
}

/** Upload a PDF via POST /upload and update the whole UI as it progresses. */
async function uploadFile(file) {
    if (state.isUploading) {
        showToast("Please wait for the current upload to finish.", "error");
        return;
    }

    const validationError = validatePdf(file);
    if (validationError) {
        showToast(validationError, "error");
        return;
    }

    const conversationId = state.conversationId;
    state.isUploading = true;
    state.hasInteracted = true;
    removeDropzone();
    removeSuggestions();
    closeSidebar();

    const attachment = addAttachmentMessage(file);
    renderDocumentCard({ kind: "uploading", file, progress: 0 });
    renderAll();

    try {
        const result = await uploadPdfRequest(file, {
            onProgress(fraction) {
                attachment.setProgress(fraction);
                renderDocumentCard({ kind: "uploading", file, progress: fraction });
            },
            onUploaded() {
                attachment.setProcessing();
                renderDocumentCard({ kind: "uploading", file, progress: null });
            },
        });

        // Save the document returned by the backend — its ID is sent with every question.
        state.document = {
            id: result.document_id,
            filename: result.filename || file.name,
            totalChunks: result.total_chunks,
            size: file.size,
            uploadedAt: new Date().toISOString(),
        };
        saveDocument(state.document);

        if (conversationId !== state.conversationId) return;

        attachment.setDone(result.total_chunks);
        const { body } = addAssistantMessage(UPLOAD_SUCCESS_TEXT);
        addSuggestions(body);
        dom.questionInput.focus();
    } catch (error) {
        if (error.status === -1 || conversationId !== state.conversationId) return; // cancelled

        attachment.setError("Upload failed");
        addErrorMessage("I couldn't process that PDF", error.message);
        if (!state.document) addDropzone();
        showToast(error.message, "error");
    } finally {
        if (conversationId === state.conversationId) {
            state.isUploading = false;
            state.uploadRequest = null;
        }
        renderDocumentCard();
        renderAll();
    }
}

/** Send a question via POST /ask and render the answer with its source pages. */
async function askQuestion(question, { echo = true } = {}) {
    question = question.trim();
    if (!question || state.isAsking || state.isUploading) return;

    if (!state.document) {
        showToast("Upload a PDF first, then ask your question.", "error");
        return;
    }

    const conversationId = state.conversationId;
    const controller = new AbortController();
    state.askController = controller;
    state.isAsking = true;
    state.hasInteracted = true;

    removeSuggestions();
    if (echo) addMessage("user", question);
    const typingRow = showTypingIndicator();
    renderAll();

    try {
        const { answer, sourcePages } = await askRequest(question, state.document.id, controller.signal);
        if (conversationId !== state.conversationId) return;

        typingRow.remove();
        addAnswerMessage(answer, sourcePages);
    } catch (error) {
        if (error.name === "AbortError" || conversationId !== state.conversationId) return;

        typingRow.remove();
        addErrorMessage("I couldn't answer that", error.message, () =>
            askQuestion(question, { echo: false })
        );
    } finally {
        if (conversationId === state.conversationId) {
            state.isAsking = false;
            state.askController = null;
            renderAll();
            if (window.matchMedia("(pointer: fine)").matches) dom.questionInput.focus();
        }
    }
}

function submitComposer() {
    const question = dom.questionInput.value;
    if (!question.trim() || dom.sendButton.disabled) return;

    dom.questionInput.value = "";
    autoResizeInput();
    askQuestion(question);
}


/* ==========================================================================
   Sidebar (off-canvas on tablet / mobile)
   ========================================================================== */

function openSidebar() {
    dom.app.classList.add("sidebar-open");
    dom.sidebarBackdrop.hidden = false;
    dom.menuButton.setAttribute("aria-expanded", "true");
}

function closeSidebar() {
    dom.app.classList.remove("sidebar-open");
    dom.sidebarBackdrop.hidden = true;
    dom.menuButton.setAttribute("aria-expanded", "false");
}

function openFilePicker() {
    if (state.isUploading) return;
    dom.fileInput.click();
}


/* ==========================================================================
   Event wiring
   ========================================================================== */

function bindEvents() {
    dom.composerForm.addEventListener("submit", (event) => {
        event.preventDefault();
        submitComposer();
    });

    // Enter sends; Shift+Enter adds a new line. Ignore Enter while composing (IME).
    dom.questionInput.addEventListener("keydown", (event) => {
        if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
            event.preventDefault();
            submitComposer();
        }
    });

    dom.questionInput.addEventListener("input", () => {
        autoResizeInput();
        renderControls();
    });

    dom.uploadButton.addEventListener("click", openFilePicker);
    dom.newChatButton.addEventListener("click", newChat);
    dom.clearChatButton.addEventListener("click", clearChat);

    dom.fileInput.addEventListener("change", () => {
        const file = dom.fileInput.files[0];
        dom.fileInput.value = ""; // allow re-selecting the same file later
        if (file) uploadFile(file);
    });

    dom.menuButton.addEventListener("click", openSidebar);
    dom.sidebarClose.addEventListener("click", closeSidebar);
    dom.sidebarBackdrop.addEventListener("click", closeSidebar);
    document.addEventListener("keydown", (event) => {
        if (event.key === "Escape") closeSidebar();
    });

    bindWindowDragAndDrop();
}

/** Allow a PDF to be dropped anywhere on the page. */
function bindWindowDragAndDrop() {
    let dragDepth = 0;
    const hasFiles = (event) => Array.from(event.dataTransfer?.types || []).includes("Files");

    window.addEventListener("dragenter", (event) => {
        if (!hasFiles(event)) return;
        event.preventDefault();
        dragDepth += 1;
        if (!state.isUploading) dom.dropOverlay.hidden = false;
    });

    window.addEventListener("dragover", (event) => {
        if (!hasFiles(event)) return;
        event.preventDefault(); // required so the browser allows dropping
        event.dataTransfer.dropEffect = state.isUploading ? "none" : "copy";
    });

    window.addEventListener("dragleave", (event) => {
        if (!hasFiles(event)) return;
        dragDepth = Math.max(0, dragDepth - 1);
        if (dragDepth === 0) dom.dropOverlay.hidden = true;
    });

    window.addEventListener("drop", (event) => {
        if (!hasFiles(event)) return;
        event.preventDefault(); // stop the browser from opening the PDF
        dragDepth = 0;
        dom.dropOverlay.hidden = true;

        const files = Array.from(event.dataTransfer.files);
        if (files.length > 1) showToast(`One PDF at a time — uploading “${files[0].name}”.`);
        if (files.length) uploadFile(files[0]);
    });
}


/* ==========================================================================
   Start-up
   ========================================================================== */

function init() {
    state.document = loadDocument();
    bindEvents();
    renderDocumentCard();
    startConversation();
}

init();
