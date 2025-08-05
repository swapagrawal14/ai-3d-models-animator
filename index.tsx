/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */
import { GoogleGenAI } from '@google/genai';

declare global {
  interface Window {
    modelViewer: ModelViewerElement | null;
    animationFrameId: number | null;
  }
}

// --- TYPE DEFINITIONS ---
interface ModelViewerElement extends HTMLElement {
  src: string;
  shadowRoot: ShadowRoot;
  addEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject,
    options?: boolean | AddEventListenerOptions,
  ): void;
  orientation?: string;
  scale?: string;
  cameraOrbit?: string;
  cameraTarget?: string;
}

// --- DOM ELEMENT REFERENCES ---
const modelUrlInput = document.getElementById(
  'model-url-input',
) as HTMLInputElement;
const fileUploadInput = document.getElementById(
  'file-upload-input',
) as HTMLInputElement;
const loadedStatusDiv = document.getElementById(
  'loaded-status',
) as HTMLDivElement;
const loadModelBtn = document.getElementById(
  'load-model-btn',
) as HTMLButtonElement;
const animationPromptInput = document.getElementById(
  'animation-prompt-input',
) as HTMLTextAreaElement;
const generateAnimationBtn = document.getElementById(
  'generate-animation-btn',
) as HTMLButtonElement;
const downloadAnimationBtn = document.getElementById(
  'download-animation-btn',
) as HTMLButtonElement;
const viewerContainer = document.getElementById(
  'viewer-container',
) as HTMLElement;
const loader = document.getElementById('loader');
const successMessageDiv = document.getElementById(
  'success-message',
) as HTMLDivElement;
const errorMessageDiv = document.getElementById(
  'error-message',
) as HTMLDivElement;
const apiKeyForm = document.getElementById('api-key-form') as HTMLDivElement;
const apiKeyInput = document.getElementById(
  'api-key-input',
) as HTMLInputElement;
const saveApiKeyBtn = document.getElementById(
  'save-api-key-btn',
) as HTMLButtonElement;
const apiKeyDisplay = document.getElementById(
  'api-key-display',
) as HTMLDivElement;
const editApiKeyBtn = document.getElementById(
  'edit-api-key-btn',
) as HTMLButtonElement;

// --- GEMINI API SETUP ---
const MODEL_VIEWER_SYSTEM_INSTRUCTIONS = `You are an expert who writes JavaScript code to animate a 3D model using Google's <model-viewer> web component.
The component is on the page accessible via the global variable \`window.modelViewer\`.
You can animate \`orientation\`, \`scale\`, \`cameraOrbit\`, and \`cameraTarget\`.
To create smooth animations, you MUST use \`requestAnimationFrame\`.
A global variable \`window.animationFrameId\` is available. Before starting a new animation, you must cancel the previous one: \`if (window.animationFrameId) { cancelAnimationFrame(window.animationFrameId); }\`.
Example for continuous rotation:
\`\`\`javascript
if (window.animationFrameId) { cancelAnimationFrame(window.animationFrameId); }
let yaw = 0;
function animate() {
  yaw += 0.5;
  if (window.modelViewer) {
    window.modelViewer.orientation = \`0deg \${yaw}deg 0deg\`;
  }
  window.animationFrameId = requestAnimationFrame(animate);
}
animate();
\`\`\`
Provide ONLY the JavaScript code block.`;

let ai: GoogleGenAI | null = null;

// --- APPLICATION STATE ---
let mediaRecorder: MediaRecorder | null = null;
let recordedChunks: Blob[] = [];
let currentModelUrl: string | null = null;

// Make viewer objects globally accessible for the generated code
window.modelViewer = null;
window.animationFrameId = null;

/**
 * Sets the loading state of the UI.
 * @param isLoading - Whether the app is in a loading state.
 */
function setLoading(isLoading: boolean) {
  if (isLoading) {
    loader?.classList.remove('hidden');
    generateAnimationBtn.disabled = true;
    loadModelBtn.disabled = true;
  } else {
    loader?.classList.add('hidden');
    // Only enable generate button if API key is set
    if (ai) {
      generateAnimationBtn.disabled = false;
    }
    loadModelBtn.disabled = false;
  }
}

/**
 * Displays a success message in the UI.
 * @param message - The message to display.
 */
function showSuccess(message: string) {
  if (!successMessageDiv) return;
  successMessageDiv.textContent = message;
  successMessageDiv.classList.remove('hidden');
  errorMessageDiv?.classList.add('hidden');
}

/**
 * Displays an error message in the UI.
 * @param message - The error message to display.
 */
function showError(message: string) {
  if (!errorMessageDiv) return;
  errorMessageDiv.textContent = message;
  errorMessageDiv.classList.remove('hidden');
  successMessageDiv?.classList.add('hidden');
}

/** Hides all messages. */
function hideMessages() {
  errorMessageDiv?.classList.add('hidden');
  successMessageDiv?.classList.add('hidden');
}

/**
 * Extracts JavaScript code from a markdown code block.
 * @param text - The text containing the code block.
 * @returns The extracted code, or the original text if no block is found.
 */
function getCode(text: string): string {
  const codeRegex = /```(?:javascript)?\n([\s\S]*?)\n```/;
  const match = text.match(codeRegex);
  return match ? match[1].trim() : text.trim();
}

/** Clears the viewer container and resets state. */
function clearViewer() {
  viewerContainer.innerHTML = '';
  if (window.animationFrameId) {
    cancelAnimationFrame(window.animationFrameId);
  }
  if (currentModelUrl && currentModelUrl.startsWith('blob:')) {
    URL.revokeObjectURL(currentModelUrl);
  }
  currentModelUrl = null;
  window.modelViewer = null;
  window.animationFrameId = null;
  downloadAnimationBtn.disabled = true;
  loadedStatusDiv.classList.add('hidden');
}

/**
 * Updates the status message to show which file is loaded.
 * @param name - The name of the loaded model/file.
 */
function updateLoadedStatus(name: string) {
  loadedStatusDiv.innerHTML = `<b>Loaded:</b> ${name}`;
  loadedStatusDiv.classList.remove('hidden');
}

/** Loads a .glb model into <model-viewer>. */
function loadGlbModel(url: string, name: string) {
  clearViewer();
  hideMessages();
  setLoading(true);

  currentModelUrl = url;

  const modelViewer = document.createElement(
    'model-viewer',
  ) as ModelViewerElement;
  modelViewer.id = 'viewer';
  modelViewer.src = url;
  modelViewer.setAttribute('alt', `A 3D model of ${name}`);
  modelViewer.setAttribute('camera-controls', '');
  modelViewer.setAttribute('touch-action', 'pan-y');
  modelViewer.setAttribute('shadow-intensity', '1');
  viewerContainer.appendChild(modelViewer);
  window.modelViewer = modelViewer;

  modelViewer.addEventListener('error', (event: any) => {
    console.error('Model loading error:', event);
    const error = event.detail?.sourceError?.message ?? 'Unknown error';
    const message = url.startsWith('blob:')
      ? `Failed to load the uploaded file. It might be corrupt or not a valid .glb model. Error: ${error}`
      : `Failed to load model from URL. This is often due to server security (CORS). Please try uploading the file directly. Error: ${error}`;
    showError(message);
    setLoading(false);
  });

  modelViewer.addEventListener('load', () => {
    updateLoadedStatus(name);
    setLoading(false);
  }, { once: true });
}

/** Handles loading from the file input. */
function handleFileUpload(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) {
    showError('No file selected.');
    return;
  }
  const objectURL = URL.createObjectURL(file);
  loadGlbModel(objectURL, file.name);
}

/** Main function to handle loading from the URL input. */
function handleLoadModelFromUrl() {
  const input = modelUrlInput.value.trim();
  if (!input) {
    showError('Please enter a model URL.');
    return;
  }
  if (!input.toLowerCase().endsWith('.glb')) {
    showError('Please provide a direct URL to a .glb file.');
    return;
  }
  const fileName = input.substring(input.lastIndexOf('/') + 1);
  loadGlbModel(input, fileName);
}

/** Handles the "Animate" button click. */
async function handleGenerateAnimation() {
  if (!ai) {
    showError('Please set your Gemini API key first.');
    return;
  }
  const prompt = animationPromptInput.value.trim();
  if (!prompt) {
    showError('Please describe the animation you want to see.');
    return;
  }
  if (!window.modelViewer) {
    showError('Please load a model first.');
    return;
  }

  hideMessages();
  setLoading(true);

  try {
    const response = await ai.models.generateContent({
      model: 'gemini-2.5-flash',
      contents: prompt,
      config: { systemInstruction: MODEL_VIEWER_SYSTEM_INSTRUCTIONS },
    });

    const animationCode = getCode(response.text);

    if (animationCode) {
      new Function(animationCode)();
      downloadAnimationBtn.disabled = false;
    } else {
      showError('Could not generate an animation. Please try another prompt.');
      console.warn('No code block found in AI response:', response.text);
    }
  } catch (error) {
    console.error('Error generating animation:', error);
    showError(
      `An error occurred during animation generation: ${
        (error as Error).message || 'Please try again.'
      }`,
    );
  } finally {
    setLoading(false);
  }
}

/** Handles animation download. */
function handleDownloadAnimation() {
  const modelViewer = window.modelViewer;
  if (!modelViewer?.shadowRoot) {
    showError('Cannot download, model viewer is not ready.');
    return;
  }

  const canvas = modelViewer.shadowRoot.querySelector('canvas');
  if (!canvas) {
    showError('Could not find canvas to record.');
    return;
  }

  recordedChunks = [];
  const stream = canvas.captureStream(30);
  mediaRecorder = new MediaRecorder(stream, { mimeType: 'video/webm' });

  mediaRecorder.ondataavailable = (event) => {
    if (event.data.size > 0) {
      recordedChunks.push(event.data);
    }
  };

  mediaRecorder.onstop = () => {
    const blob = new Blob(recordedChunks, { type: 'video/webm' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'animation.webm';
    document.body.appendChild(a);
    a.click();
    window.URL.revokeObjectURL(url);
    document.body.removeChild(a);
    downloadAnimationBtn.disabled = false;
    downloadAnimationBtn.textContent = 'Download Animation';
    downloadAnimationBtn.classList.remove('recording');
  };

  mediaRecorder.start();
  downloadAnimationBtn.disabled = true;
  downloadAnimationBtn.textContent = 'Recording... (10s)';
  downloadAnimationBtn.classList.add('recording');

  setTimeout(() => {
    mediaRecorder?.stop();
  }, 10000);
}

/**
 * Initializes the Gemini AI client and updates the UI.
 * @param apiKey - The Gemini API key.
 */
function initializeAi(apiKey: string) {
  try {
    ai = new GoogleGenAI({ apiKey: apiKey });
    apiKeyForm.classList.add('hidden');
    apiKeyDisplay.classList.remove('hidden');
    animationPromptInput.disabled = false;
    animationPromptInput.placeholder = 'e.g., Make it spin continuously';
    const isLoading = !loader?.classList.contains('hidden');
    generateAnimationBtn.disabled = isLoading;
    showSuccess('API Key saved.');
  } catch (error) {
    console.error('Failed to initialize GoogleGenAI', error);
    showError(
      `Failed to initialize AI. Please check if your key is valid. Error: ${
        (error as Error).message
      }`,
    );
    ai = null;
  }
}

/** Saves API key from input to localStorage and initializes AI. */
function handleSaveApiKey() {
  hideMessages();
  const apiKey = apiKeyInput.value.trim();
  if (!apiKey) {
    showError('Please enter an API key.');
    return;
  }
  localStorage.setItem('gemini_api_key', apiKey);
  initializeAi(apiKey);
}

/** Clears API key from state and localStorage, returns to edit mode. */
function handleEditApiKey() {
  hideMessages();
  localStorage.removeItem('gemini_api_key');
  ai = null;
  apiKeyForm.classList.remove('hidden');
  apiKeyDisplay.classList.add('hidden');
  apiKeyInput.value = '';
  animationPromptInput.disabled = true;
  generateAnimationBtn.disabled = true;
  animationPromptInput.placeholder = 'First, save your API key above.';
}

/** Loads API key from localStorage on startup. */
function loadApiKey() {
  const savedKey = localStorage.getItem('gemini_api_key');
  if (savedKey) {
    apiKeyInput.value = savedKey;
    initializeAi(savedKey);
  }
}

// --- EVENT LISTENERS ---
fileUploadInput?.addEventListener('change', handleFileUpload);
loadModelBtn?.addEventListener('click', handleLoadModelFromUrl);
generateAnimationBtn?.addEventListener('click', handleGenerateAnimation);
downloadAnimationBtn?.addEventListener('click', handleDownloadAnimation);
saveApiKeyBtn?.addEventListener('click', handleSaveApiKey);
editApiKeyBtn?.addEventListener('click', handleEditApiKey);

// --- INITIAL LOAD ---
loadApiKey();
handleLoadModelFromUrl(); // Load the default model on page load
