import { showToast } from "./ui.js";

const ERROR_MESSAGES = {
    "not-allowed": "Microphone permission denied. Please allow mic access in your browser settings.",
    "service-not-allowed": "Voice search is blocked in this browser context.",
    "no-speech": "No speech detected. Tap the mic and try again.",
    "audio-capture": "No microphone found on this device.",
    network: "Network error during voice recognition. Please try again."
};

export function initVoiceSearch({ inputId = "search-input", buttonId = "voice-search-btn", onTranscript } = {}) {
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    const btn = document.getElementById(buttonId);
    const input = document.getElementById(inputId);

    if (!btn || !input) return { supported: false, stop: () => {} };

    if (!SpeechRecognition) {
        btn.classList.add("hidden");
        return { supported: false, stop: () => {} };
    }

    btn.classList.remove("hidden");

    let savedPlaceholder = input.getAttribute("placeholder") || "Search ShopEase...";
    let recognition = null;
    let listening = false;
    let finalTranscript = "";
    let latestInterim = "";

    const setListeningUI = (active) => {
        if (active && !listening) {
            savedPlaceholder = input.getAttribute("placeholder") || savedPlaceholder;
        }
        listening = active;
        btn.classList.toggle("is-listening", active);
        btn.setAttribute("aria-pressed", active ? "true" : "false");
        btn.setAttribute("title", active ? "Stop listening" : "Voice search");
        input.setAttribute("placeholder", active ? "Listening..." : savedPlaceholder);
    };

    const triggerSearch = (text) => {
        const cleaned = (text || "").trim();
        if (!cleaned) return;
        input.value = cleaned;
        if (typeof onTranscript === "function") {
            onTranscript(cleaned);
        } else {
            input.dispatchEvent(new Event("input", { bubbles: true }));
        }
    };

    const stop = () => {
        if (recognition && listening) {
            try {
                recognition.stop();
            } catch {
                // Ignore already-stopped errors
            }
        }
        setListeningUI(false);
    };

    const start = () => {
        finalTranscript = "";
        latestInterim = "";
        recognition = new SpeechRecognition();
        recognition.interimResults = true;
        recognition.continuous = false;
        recognition.maxAlternatives = 1;
        recognition.lang = navigator.language || "en-IN";

        recognition.onstart = () => {
            setListeningUI(true);
        };

        recognition.onresult = (event) => {
            let interim = "";
            let finalized = "";
            for (let i = event.resultIndex; i < event.results.length; i++) {
                const res = event.results[i];
                const transcript = (res[0]?.transcript || "").trim();
                if (!transcript) continue;
                if (res.isFinal) {
                    finalized += (finalized ? " " : "") + transcript;
                } else {
                    interim += (interim ? " " : "") + transcript;
                }
            }

            if (finalized) {
                finalTranscript = (finalTranscript ? finalTranscript + " " : "") + finalized;
                latestInterim = "";
                input.value = finalTranscript;
                stop();
                triggerSearch(finalTranscript);
            } else if (interim) {
                latestInterim = interim;
                input.value = (finalTranscript ? finalTranscript + " " : "") + interim;
            }
        };

        recognition.onerror = (event) => {
            const code = event?.error || "";
            if (code && code !== "aborted") {
                showToast(ERROR_MESSAGES[code] || "Voice search error. Please try again.");
            }
            setListeningUI(false);
        };

        recognition.onend = () => {
            const hadFinal = Boolean(finalTranscript);
            const fallback = latestInterim.trim();
            setListeningUI(false);
            if (!hadFinal && fallback) {
                triggerSearch(fallback);
            }
        };

        try {
            recognition.start();
        } catch {
            setListeningUI(false);
            showToast("Unable to start voice search. Please try again.");
        }
    };

    btn.addEventListener("click", (e) => {
        e.preventDefault();
        if (listening) stop();
        else start();
    });

    return { supported: true, stop, start };
}
