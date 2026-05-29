/*

*/

(function () {

    var watch_media_view = function () {
        console.log('watch_media_view');

        const com_media = document.getElementById('com-media');

        if (com_media) {

            // configuration: watch for children added/removed anywhere under com_media
            const config = { attributes: false, childList: true, subtree: true };

            // debounce delay in ms — increase if children are added in long bursts
            const DEBOUNCE_MS = 80;

            let observer;               // declared here so callback can access it
            let debounceTimer = null;   // timer id for batching rapid mutations
            let processing = false;     // avoid re-entrancy

            let page_load_mutations = true;

            // Put whatever DOM changes you need into this function.
            // IMPORTANT: this function will be called while the observer is disconnected.
            function doSafeManipulation() {
                console.log('page_load_mutations: ', page_load_mutations);
                if (page_load_mutations) {
                    page_load_mutations = false;
                    return;
                }
                // It's not ideal to reload the page, but I can't find a native Joomla way to set
                // up a media item properly, with all the menu actions and so on, so this is a sane
                // compromise.
                location.reload();
            }

            // Called once the debounce settles (i.e. "all mutations have finished" window)
            function processMutations() {
                // prevent overlapping processing
                if (processing) return;
                processing = true;

                try {
                    // drain any queued mutation records (good practice)
                    if (observer) observer.disconnect();

                    // Do DOM changes with observer disconnected to avoid re-triggering.
                    // You can also await async operations here if needed, but be careful:
                    // if you await, the observer remains disconnected until you reattach later.
                    doSafeManipulation();
                } catch (err) {
                    console.error('Error during safe manipulation:', err);
                } finally {
                // re-attach observer after manipulations finished
                if (observer) observer.observe(com_media, config);
                    processing = false;
                }
            }

            // The mutation callback just identifies relevant mutations and restarts the debounce.
            const callback = (mutationList, obs) => {
                let relevant = false;

                for (const mutation of mutationList) {
                    // The mutation target may be a deep descendant; check closest ancestor
                    // for .media-browser-items rather than .classList.contains on the target itself.
                    //console.log(mutation);
                    /*if (
                        mutation.target && mutation.target.closest && (
                            mutation.target.closest('.media-browser-items')
                         || mutation.target.closest('.media-browser-table')
                        )
                    ) {*/
                    if (
                        mutation.target && (
                            mutation.target.classList.contains('media-browser-items')
                         || mutation.target.closest('.media-browser-table')
                        )
                    ) {
                        console.log(mutation.target);
                        relevant = true;
                        break;
                    }
                }

                if (!relevant) return; // ignore mutations that don't affect media-browser-items

                // Reset debounce timer so we wait until mutations stop happening
                if (debounceTimer) clearTimeout(debounceTimer);

                debounceTimer = setTimeout(() => {
                // flush MutationObserver records and then process
                // takeRecords isn't strictly necessary here, but it's safe to call
                if (observer) observer.takeRecords();
                    processMutations();
                }, DEBOUNCE_MS);
            };

            // Create and start observer
            observer = new MutationObserver(callback);
            observer.observe(com_media, config);

            // Optional: if you want an initial pass (in case the content is already present)
            // you can trigger the manipulation once on load:
            // setTimeout(processMutations, 0);
        }

    };
    const querySelectorFrom = (selector, elements) => {
        const elementsArr = [...elements];
        return [...document.querySelectorAll(selector)].filter(elm => elementsArr.includes(elm));
    }

    const ready = function(fn) {
        if (document.attachEvent ? document.readyState === "complete" : document.readyState !== "loading") {
            fn();
        } else {
            document.addEventListener('DOMContentLoaded', fn);
        }
    }

    ready(watch_media_view);
})();
