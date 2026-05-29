(function () {

    const DEBUG = false; // set true for verbose logging

    var watch_media_view = function () {
        if (DEBUG) console.log('watch_media_view');

        const com_media = document.getElementById("com-media");

        if (com_media) {
            // -------------------------
            // Configuration / state
            // -------------------------
            const config = { attributes: false, childList: true, subtree: true };
            const DEBOUNCE_MS = 80;
            let observer;
            let debounceTimer = null;
            let processing = false;

            // Track concurrent uploads. Use a counter rather than a boolean so multiple uploads work.
            let activeUploads = 0;
            const UPLOAD_FALLBACK_TIMEOUT = 30_000; // 30s fallback in case a request never finishes

            // change this regex to match your upload endpoint(s) precisely
            // (adjust as necessary; currently matches typical Joomla com_media api.files calls)
            const uploadUrlRE = /\/administrator\/index\.php.*(?:task=api\.files|option=com_media)/;

            // -------------------------
            // File type detection sets
            // -------------------------
            const documentExtensions = new Set(['pdf','doc','docx','ppt','pptx','xls','xlsx','odt','rtf','txt','md']);
            const imageExtensions = new Set(['jpg','jpeg','png','gif','webp','svg','ico','tiff','bmp','heic']);
            const audioExtensions = new Set(['mp3','wav','ogg','m4a','flac','aac']);
            const videoExtensions = new Set(['mp4','webm','ogg','mov','avi','mkv','wmv']);
            const otherIgnored = new Set(['zip','tar','gz']);

            // utility to get extension from filename
            function extFromName(name) {
                if (!name || typeof name !== 'string') return '';
                const i = name.lastIndexOf('.');
                if (i === -1) return '';
                return name.slice(i + 1).toLowerCase();
            }

            // returns true if file should cause a thumbnail-generation reload (document)
            function isDocumentFile(file) {
                try {
                    if (!file) return false;
                    // prefer MIME check if available
                    if (file.type) {
                        const t = file.type.toLowerCase();
                        // PDF
                        if (t === 'application/pdf') return true;
                        // Office / OpenXML types (common)
                        if (t === 'application/msword' ||
                            t === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
                            t === 'application/vnd.ms-excel' ||
                            t === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' ||
                            t === 'application/vnd.ms-powerpoint' ||
                            t === 'application/vnd.openxmlformats-officedocument.presentationml.presentation') {
                            return true;
                        }
                        // plain text / rich text
                        if (t.startsWith('text/')) return true;
                    }

                    // fallback to extension
                    const ext = extFromName(file.name);
                    if (!ext) return false;
                    if (documentExtensions.has(ext)) return true;

                    // explicitly ignore images / audio / video / archives
                    if (imageExtensions.has(ext) || audioExtensions.has(ext) || videoExtensions.has(ext) || otherIgnored.has(ext)) {
                        return false;
                    }

                    // For unknown extensions, be conservative and treat as non-document by default.
                    return false;
                } catch (e) {
                    // on error, don't mark as document
                    return false;
                }
            }

            // -------------------------
            // Utility: mark upload started/finished
            // -------------------------
            function markUploadStarted() {
                activeUploads += 1;
                if (DEBUG) console.log('upload started, activeUploads=', activeUploads);
                // return an id to allow matching the finish call to a timeout cleanup
                const id = Symbol("upload");
                const to = setTimeout(() => {
                    // fallback decrement if something goes wrong (timeout)
                    if (activeUploads > 0) {
                        activeUploads -= 1;
                        if (DEBUG) console.warn('upload fallback timeout; activeUploads=', activeUploads);
                    }
                }, UPLOAD_FALLBACK_TIMEOUT);
                return { id, to };
            }

            function markUploadFinished(timeoutHandle) {
                // clear fallback and decrement counter
                try {
                    if (timeoutHandle && timeoutHandle.to) clearTimeout(timeoutHandle.to);
                } catch (e) {
                    // ignore
                }
                if (activeUploads > 0) activeUploads -= 1;
                if (DEBUG) console.log('upload finished, activeUploads=', activeUploads);
            }

            // -------------------------
            // Detect uploads: fetch wrapper (scoped)
            // -------------------------
            (function wrapFetchScoped() {
                if (!window.fetch) return;
                const originalFetch = window.fetch;

                window.fetch = async function (input, init = {}) {
                    // determine url string
                    let urlStr = '';
                    try {
                        if (typeof input === 'string') {
                            urlStr = input;
                        } else if (input && input.url) {
                            urlStr = input.url;
                        } else {
                            urlStr = String(input);
                        }
                    } catch (e) {
                        urlStr = String(input);
                    }

                    // determine method and body
                    const method =
                        (init && init.method) ||
                        (typeof input === "object" && input.method) ||
                        "GET";
                    const body =
                        (init && init.body) ||
                        (typeof input === "object" && input.body);

                    // only consider requests to the media upload endpoint
                    const isTargetEndpoint = uploadUrlRE.test(urlStr);

                    // only mark uploads if it's targeting our endpoint and has at least one document File
                    let isUpload = false;
                    if (isTargetEndpoint && /^(POST|PUT|PATCH)$/i.test(method) && body instanceof FormData) {
                        for (const pair of body.entries()) {
                            const val = pair[1];
                            if (val instanceof File || (typeof File !== "undefined" && val instanceof File)) {
                                if (isDocumentFile(val)) {
                                    isUpload = true;
                                    break;
                                }
                            }
                        }
                    }

                    let timeoutHandle;
                    if (isUpload) {
                        timeoutHandle = markUploadStarted();
                    }

                    try {
                        const resp = await originalFetch.apply(this, arguments);

                        // if response is not a normal 2xx, log details for debugging
                        if (!resp || !resp.ok) {
                            try {
                                const text = await resp.clone().text();
                                console.warn('Fetch to', urlStr, 'returned', resp && resp.status, text);
                            } catch (e) {
                                console.warn('Fetch to', urlStr, 'returned non-ok and failed to read body', e);
                            }
                        } else if (DEBUG) {
                            if (isUpload) console.log('Fetch upload OK for', urlStr, 'status', resp.status);
                        }

                        if (isUpload) {
                            markUploadFinished(timeoutHandle);
                        }

                        return resp;
                    } catch (err) {
                        // network / protocol error — log it
                        console.error('Fetch error for', urlStr, err);
                        // ensure we clear the upload mark if we set one
                        if (isUpload) {
                            markUploadFinished(timeoutHandle);
                        }
                        throw err;
                    }
                };
            })();

            // -------------------------
            // Detect uploads: XMLHttpRequest wrapper (scoped)
            // -------------------------
            (function wrapXHRScoped() {
                if (!window.XMLHttpRequest) return;
                const OriginalXHR = window.XMLHttpRequest;

                function WrappedXHR() {
                    const xhr = new OriginalXHR();
                    let maybeUploadHandle = null;
                    let isUploadRequest = false;
                    let __method = null;
                    let __url = null;

                    // wrap open to capture method and maybe URL if you want to filter by endpoint
                    const origOpen = xhr.open;
                    xhr.open = function (method, url) {
                        try {
                            __method = method;
                            __url = url;
                        } catch (e) {
                            // ignore
                        }
                        return origOpen.apply(xhr, arguments);
                    };

                    // wrap send to inspect body
                    const origSend = xhr.send;
                    xhr.send = function (body) {
                        try {
                            const isTargetUrl = typeof __url === 'string' && uploadUrlRE.test(__url);

                            if (isTargetUrl && /^(POST|PUT|PATCH)$/i.test(__method || '')) {
                                // If body is FormData, check for File entries and only consider document files
                                if (body instanceof FormData) {
                                    for (const entry of body.entries()) {
                                        const val = entry[1];
                                        if (val instanceof File || (typeof File !== "undefined" && val instanceof File)) {
                                            if (isDocumentFile(val)) {
                                                isUploadRequest = true;
                                                break;
                                            }
                                        }
                                    }
                                }
                                // If using send(File) directly, we can inspect the File
                                if (!isUploadRequest && (body instanceof File)) {
                                    if (isDocumentFile(body)) {
                                        isUploadRequest = true;
                                    }
                                }
                                // If body is Blob with no filename, we cannot reliably detect -> treat as non-document
                            }

                            if (isUploadRequest) {
                                maybeUploadHandle = markUploadStarted();

                                // Hook readystatechange to clear on completion
                                const clearOnFinish = () => {
                                    if (xhr.readyState === 4) { // DONE
                                        try {
                                            const status = xhr.status;
                                            if (!status || status < 200 || status >= 300) {
                                                // attempt to read responseText for debugging
                                                if (DEBUG) console.warn('XHR to', __url, 'finished with status', status, 'responseText:', xhr.responseText);
                                            } else if (DEBUG) {
                                                console.log('XHR upload OK for', __url, 'status', status);
                                            }
                                        } catch (e) {
                                            if (DEBUG) console.warn('Error while reading XHR response for', __url, e);
                                        }
                                        markUploadFinished(maybeUploadHandle);
                                        xhr.removeEventListener('readystatechange', clearOnFinish);
                                    }
                                };
                                xhr.addEventListener('readystatechange', clearOnFinish);

                                // Also add an error/abort handler as a fallback
                                const clearOnAbortOrError = () => {
                                    if (DEBUG) console.warn('XHR to', __url, 'aborted or errored');
                                    markUploadFinished(maybeUploadHandle);
                                    xhr.removeEventListener('abort', clearOnAbortOrError);
                                    xhr.removeEventListener('error', clearOnAbortOrError);
                                };
                                xhr.addEventListener('abort', clearOnAbortOrError);
                                xhr.addEventListener('error', clearOnAbortOrError);
                            }
                        } catch (e) {
                            if (DEBUG) console.error('Error inspecting XHR send', e);
                            // ignore inspection errors; don't block the request
                        }

                        return origSend.apply(xhr, arguments);
                    };

                    return xhr;
                }

                // copy prototype so instanceof still works
                WrappedXHR.prototype = OriginalXHR.prototype;
                window.XMLHttpRequest = WrappedXHR;
            })();

            // -------------------------
            // Detect uploads: file input & drag/drop fallbacks
            // -------------------------
            (function attachFileInputListeners() {
                // If a file input changes, it usually precedes an upload. Mark start with a tiny timeout
                // so the upload wrappers above can catch the actual network request; this is a safety net.
                document.addEventListener(
                    "change",
                    (ev) => {
                        try {
                            const t = ev.target;
                            if (t && t.tagName === "INPUT" && t.type === "file" && t.files && t.files.length) {
                                // if at least one selected file is a document type, mark upload started
                                let anyDocument = false;
                                for (const f of t.files) {
                                    if (isDocumentFile(f)) {
                                        anyDocument = true;
                                        break;
                                    }
                                }
                                if (anyDocument) {
                                    const h = markUploadStarted();
                                    // If network wrappers clear the counter, this will simply decrement once more when we clear here.
                                    // Otherwise clear after a short period if nothing happened (fallback).
                                    setTimeout(() => markUploadFinished(h), 5_000);
                                }
                            }
                        } catch (e) {
                            if (DEBUG) console.error('Error in file input change listener', e);
                        }
                    },
                    true
                );

                // For drag-drop upload implementations, detect drop events with files
                document.addEventListener(
                    "drop",
                    (ev) => {
                        try {
                            if (ev.dataTransfer && ev.dataTransfer.files && ev.dataTransfer.files.length) {
                                let anyDocument = false;
                                for (const f of ev.dataTransfer.files) {
                                    if (isDocumentFile(f)) {
                                        anyDocument = true;
                                        break;
                                    }
                                }
                                if (anyDocument) {
                                    const h = markUploadStarted();
                                    setTimeout(() => markUploadFinished(h), 5_000);
                                }
                            }
                        } catch (e) {
                            if (DEBUG) console.error('Error in drop listener', e);
                        }
                    },
                    true
                );
            })();

            // -------------------------
            // Safe manipulation (observer disconnected while running)
            // -------------------------
            function doSafeManipulation() {
                const mediaItems = com_media.querySelector(".media-browser-items");
                const mediaTable = com_media.querySelector(".media-browser-table");
                if (!(mediaItems || mediaTable)) return;

                // It's not ideal to reload the page, but I can't find a native Joomla way to set
                // up a media item properly, with all the menu actions and so on, so this is a sane
                // compromise.
                // When a document is uploaded we expect the server to create "filename.ext.png"
                // alongside the uploaded file; because Joomla's UI doesn't add that generated
                // thumbnail to the list, we reload to allow Joomla to fetch the complete list.
                // If you later want DOM-only reconstruction, replace the line below.
                location.reload();
                //console.log('Reload here');
            }

            // -------------------------
            // Process mutations only when upload indicator is active
            // -------------------------
            function processMutations() {
                if (processing) return;
                processing = true;

                try {
                    if (observer) observer.disconnect();

                    // Only run safe manipulation if we saw an active upload recently.
                    // Using activeUploads > 0 is the gate: ignore DOM changes otherwise.
                    if (activeUploads > 0) {
                        if (DEBUG) console.log('Processing mutations caused by upload (activeUploads=', activeUploads, ')');
                        doSafeManipulation();
                    } else {
                        if (DEBUG) console.log('Ignored mutations: not caused by upload (activeUploads=0)');
                    }
                } catch (err) {
                    console.error("Error during safe manipulation:", err);
                } finally {
                    if (observer) observer.observe(com_media, config);
                    processing = false;
                }
            }

            // -------------------------
            // Mutation callback (debounced)
            // -------------------------
            const callback = (mutationList) => {
                let relevant = false;
                for (const mutation of mutationList) {
                    // Check if mutation affects media-browser-items (or descendants).
                    if (
                        mutation.target && (
                            (mutation.target.classList &&
                                mutation.target.classList.contains('media-browser-items'))
                            || (mutation.target.closest &&
                                mutation.target.closest('.media-browser-table'))
                        )
                    ) {
                        relevant = true;
                        break;
                    }

                    // Also if nodes were added directly that contain media browser
                    /*if (mutation.addedNodes && mutation.addedNodes.length) {
                        for (const node of mutation.addedNodes) {
                            if (
                                node.nodeType === 1 &&
                                ((node.classList &&
                                    node.classList.contains &&
                                    node.classList.contains("media-browser-items")) ||
                                    (node.querySelector &&
                                        node.querySelector(".media-browser-items")))
                            ) {
                                relevant = true;
                                break;
                            }
                        }
                        if (relevant) break;
                    }*/

                }

                if (!relevant) return;

                // If relevant, debounce and then process. processMutations will only act when activeUploads > 0
                if (debounceTimer) clearTimeout(debounceTimer);
                debounceTimer = setTimeout(() => {
                    if (observer) observer.takeRecords();
                    processMutations();
                }, DEBOUNCE_MS);
            };

            // -------------------------
            // Start the observer
            // -------------------------
            observer = new MutationObserver(callback);
            observer.observe(com_media, config);

            // Optional: initial scan if media items already present and maybe an upload is in progress
            // setTimeout(processMutations, 0);
        }
    };

    const querySelectorFrom = (selector, elements) => {
        const elementsArr = [...elements];
        return [...document.querySelectorAll(selector)].filter(elm => elementsArr.includes(elm));
    };

    const ready = function(fn) {
        if (document.attachEvent ? document.readyState === "complete" : document.readyState !== "loading") {
            fn();
        } else {
            document.addEventListener('DOMContentLoaded', fn);
        }
    };

    ready(watch_media_view);
})();
