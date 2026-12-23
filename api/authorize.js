// api/authorize.js
// Real OAuth 2.0 Authorization Endpoint with PKCE, RFC 8707 Resource, and Auto-Detected Session

import crypto from 'crypto';

function canonicalizeUrl(rawUrl) {
  if (!rawUrl) return '';
  try {
    const parsed = new URL(rawUrl);
    const scheme = parsed.protocol.toLowerCase();
    const host = parsed.hostname.toLowerCase();
    const port = (parsed.port && parsed.port !== '80' && parsed.port !== '443') ? `:${parsed.port}` : '';
    let pathname = parsed.pathname.replace(/\/+$/, '');
    return `${scheme}//${host}${port}${pathname}`;
  } catch (e) {
    return rawUrl.trim().toLowerCase().replace(/\/+$/, '');
  }
}

// The AI apps that connect here, as their own marks (from @lobehub/icons, MIT;
// the marks belong to their owners). Shown on the connect page beside ours.
const AI_APPS = {
  claude: { name: "Claude", tile: "#FAF9F5", svg: "<svg aria-hidden=\"true\" focusable=\"false\" viewBox=\"0 0 24 24\" xmlns=\"http://www.w3.org/2000/svg\"><path d=\"M4.709 15.955l4.72-2.647.08-.23-.08-.128H9.2l-.79-.048-2.698-.073-2.339-.097-2.266-.122-.571-.121L0 11.784l.055-.352.48-.321.686.06 1.52.103 2.278.158 1.652.097 2.449.255h.389l.055-.157-.134-.098-.103-.097-2.358-1.596-2.552-1.688-1.336-.972-.724-.491-.364-.462-.158-1.008.656-.722.881.06.225.061.893.686 1.908 1.476 2.491 1.833.365.304.145-.103.019-.073-.164-.274-1.355-2.446-1.446-2.49-.644-1.032-.17-.619a2.97 2.97 0 01-.104-.729L6.283.134 6.696 0l.996.134.42.364.62 1.414 1.002 2.229 1.555 3.03.456.898.243.832.091.255h.158V9.01l.128-1.706.237-2.095.23-2.695.08-.76.376-.91.747-.492.584.28.48.685-.067.444-.286 1.851-.559 2.903-.364 1.942h.212l.243-.242.985-1.306 1.652-2.064.73-.82.85-.904.547-.431h1.033l.76 1.129-.34 1.166-1.064 1.347-.881 1.142-1.264 1.7-.79 1.36.073.11.188-.02 2.856-.606 1.543-.28 1.841-.315.833.388.091.395-.328.807-1.969.486-2.309.462-3.439.813-.042.03.049.061 1.549.146.662.036h1.622l3.02.225.79.522.474.638-.079.485-1.215.62-1.64-.389-3.829-.91-1.312-.329h-.182v.11l1.093 1.068 2.006 1.81 2.509 2.33.127.578-.322.455-.34-.049-2.205-1.657-.851-.747-1.926-1.62h-.128v.17l.444.649 2.345 3.521.122 1.08-.17.353-.608.213-.668-.122-1.374-1.925-1.415-2.167-1.143-1.943-.14.08-.674 7.254-.316.37-.729.28-.607-.461-.322-.747.322-1.476.389-1.924.315-1.53.286-1.9.17-.632-.012-.042-.14.018-1.434 1.967-2.18 2.945-1.726 1.845-.414.164-.717-.37.067-.662.401-.589 2.388-3.036 1.44-1.882.93-1.086-.006-.158h-.055L4.132 18.56l-1.13.146-.487-.456.061-.746.231-.243 1.908-1.312-.006.006z\" fill=\"#D97757\" fill-rule=\"nonzero\"></path></svg>" },
  chatgpt: { name: "ChatGPT", tile: "#FFFFFF", svg: "<svg aria-hidden=\"true\" focusable=\"false\" fill=\"currentColor\" fill-rule=\"evenodd\" viewBox=\"0 0 24 24\" xmlns=\"http://www.w3.org/2000/svg\"><path d=\"M9.205 8.658v-2.26c0-.19.072-.333.238-.428l4.543-2.616c.619-.357 1.356-.523 2.117-.523 2.854 0 4.662 2.212 4.662 4.566 0 .167 0 .357-.024.547l-4.71-2.759a.797.797 0 00-.856 0l-5.97 3.473zm10.609 8.8V12.06c0-.333-.143-.57-.429-.737l-5.97-3.473 1.95-1.118a.433.433 0 01.476 0l4.543 2.617c1.309.76 2.189 2.378 2.189 3.948 0 1.808-1.07 3.473-2.76 4.163zM7.802 12.703l-1.95-1.142c-.167-.095-.239-.238-.239-.428V5.899c0-2.545 1.95-4.472 4.591-4.472 1 0 1.927.333 2.712.928L8.23 5.067c-.285.166-.428.404-.428.737v6.898zM12 15.128l-2.795-1.57v-3.33L12 8.658l2.795 1.57v3.33L12 15.128zm1.796 7.23c-1 0-1.927-.332-2.712-.927l4.686-2.712c.285-.166.428-.404.428-.737v-6.898l1.974 1.142c.167.095.238.238.238.428v5.233c0 2.545-1.974 4.472-4.614 4.472zm-5.637-5.303l-4.544-2.617c-1.308-.761-2.188-2.378-2.188-3.948A4.482 4.482 0 014.21 6.327v5.423c0 .333.143.571.428.738l5.947 3.449-1.95 1.118a.432.432 0 01-.476 0zm-.262 3.9c-2.688 0-4.662-2.021-4.662-4.519 0-.19.024-.38.047-.57l4.686 2.71c.286.167.571.167.856 0l5.97-3.448v2.26c0 .19-.07.333-.237.428l-4.543 2.616c-.619.357-1.356.523-2.117.523zm5.899 2.83a5.947 5.947 0 005.827-4.756C22.287 18.339 24 15.84 24 13.296c0-1.665-.713-3.282-1.998-4.448.119-.5.19-.999.19-1.498 0-3.401-2.759-5.947-5.946-5.947-.642 0-1.26.095-1.88.31A5.962 5.962 0 0010.205 0a5.947 5.947 0 00-5.827 4.757C1.713 5.447 0 7.945 0 10.49c0 1.666.713 3.283 1.998 4.448-.119.5-.19 1-.19 1.499 0 3.401 2.759 5.946 5.946 5.946.642 0 1.26-.095 1.88-.309a5.96 5.96 0 004.162 1.713z\"></path></svg>" },
  gemini: { name: "Gemini", tile: "#FFFFFF", svg: "<svg aria-hidden=\"true\" focusable=\"false\" viewBox=\"0 0 24 24\" xmlns=\"http://www.w3.org/2000/svg\"><path d=\"M20.616 10.835a14.147 14.147 0 01-4.45-3.001 14.111 14.111 0 01-3.678-6.452.503.503 0 00-.975 0 14.134 14.134 0 01-3.679 6.452 14.155 14.155 0 01-4.45 3.001c-.65.28-1.318.505-2.002.678a.502.502 0 000 .975c.684.172 1.35.397 2.002.677a14.147 14.147 0 014.45 3.001 14.112 14.112 0 013.679 6.453.502.502 0 00.975 0c.172-.685.397-1.351.677-2.003a14.145 14.145 0 013.001-4.45 14.113 14.113 0 016.453-3.678.503.503 0 000-.975 13.245 13.245 0 01-2.003-.678z\" fill=\"#3186FF\"></path><path d=\"M20.616 10.835a14.147 14.147 0 01-4.45-3.001 14.111 14.111 0 01-3.678-6.452.503.503 0 00-.975 0 14.134 14.134 0 01-3.679 6.452 14.155 14.155 0 01-4.45 3.001c-.65.28-1.318.505-2.002.678a.502.502 0 000 .975c.684.172 1.35.397 2.002.677a14.147 14.147 0 014.45 3.001 14.112 14.112 0 013.679 6.453.502.502 0 00.975 0c.172-.685.397-1.351.677-2.003a14.145 14.145 0 013.001-4.45 14.113 14.113 0 016.453-3.678.503.503 0 000-.975 13.245 13.245 0 01-2.003-.678z\" fill=\"url(#lobe-icons-gemini-0-_R_0_)\"></path><path d=\"M20.616 10.835a14.147 14.147 0 01-4.45-3.001 14.111 14.111 0 01-3.678-6.452.503.503 0 00-.975 0 14.134 14.134 0 01-3.679 6.452 14.155 14.155 0 01-4.45 3.001c-.65.28-1.318.505-2.002.678a.502.502 0 000 .975c.684.172 1.35.397 2.002.677a14.147 14.147 0 014.45 3.001 14.112 14.112 0 013.679 6.453.502.502 0 00.975 0c.172-.685.397-1.351.677-2.003a14.145 14.145 0 013.001-4.45 14.113 14.113 0 016.453-3.678.503.503 0 000-.975 13.245 13.245 0 01-2.003-.678z\" fill=\"url(#lobe-icons-gemini-1-_R_0_)\"></path><path d=\"M20.616 10.835a14.147 14.147 0 01-4.45-3.001 14.111 14.111 0 01-3.678-6.452.503.503 0 00-.975 0 14.134 14.134 0 01-3.679 6.452 14.155 14.155 0 01-4.45 3.001c-.65.28-1.318.505-2.002.678a.502.502 0 000 .975c.684.172 1.35.397 2.002.677a14.147 14.147 0 014.45 3.001 14.112 14.112 0 013.679 6.453.502.502 0 00.975 0c.172-.685.397-1.351.677-2.003a14.145 14.145 0 013.001-4.45 14.113 14.113 0 016.453-3.678.503.503 0 000-.975 13.245 13.245 0 01-2.003-.678z\" fill=\"url(#lobe-icons-gemini-2-_R_0_)\"></path><defs><linearGradient gradientUnits=\"userSpaceOnUse\" id=\"lobe-icons-gemini-0-_R_0_\" x1=\"7\" x2=\"11\" y1=\"15.5\" y2=\"12\"><stop stop-color=\"#08B962\"></stop><stop offset=\"1\" stop-color=\"#08B962\" stop-opacity=\"0\"></stop></linearGradient><linearGradient gradientUnits=\"userSpaceOnUse\" id=\"lobe-icons-gemini-1-_R_0_\" x1=\"8\" x2=\"11.5\" y1=\"5.5\" y2=\"11\"><stop stop-color=\"#F94543\"></stop><stop offset=\"1\" stop-color=\"#F94543\" stop-opacity=\"0\"></stop></linearGradient><linearGradient gradientUnits=\"userSpaceOnUse\" id=\"lobe-icons-gemini-2-_R_0_\" x1=\"3.5\" x2=\"17.5\" y1=\"13.5\" y2=\"12\"><stop stop-color=\"#FABC12\"></stop><stop offset=\".46\" stop-color=\"#FABC12\" stop-opacity=\"0\"></stop></linearGradient></defs></svg>" },
  antigravity: { name: "Antigravity", tile: "#FFFFFF", svg: "<svg aria-hidden=\"true\" focusable=\"false\" viewBox=\"0 0 24 24\" xmlns=\"http://www.w3.org/2000/svg\"><mask height=\"23\" id=\"lobe-icons-antigravity-0-_R_0_\" maskUnits=\"userSpaceOnUse\" width=\"24\" x=\"0\" y=\"1\"><path d=\"M21.751 22.607c1.34 1.005 3.35.335 1.508-1.508C17.73 15.74 18.904 1 12.037 1 5.17 1 6.342 15.74.815 21.1c-2.01 2.009.167 2.511 1.507 1.506 5.192-3.517 4.857-9.714 9.715-9.714 4.857 0 4.522 6.197 9.714 9.715z\" fill=\"#fff\"></path></mask><g mask=\"url(#lobe-icons-antigravity-0-_R_0_)\"><g filter=\"url(#lobe-icons-antigravity-1-_R_0_)\"><path d=\"M-1.018-3.992c-.408 3.591 2.686 6.89 6.91 7.37 4.225.48 7.98-2.043 8.387-5.633.408-3.59-2.686-6.89-6.91-7.37-4.225-.479-7.98 2.043-8.387 5.633z\" fill=\"#FFE432\"></path></g><g filter=\"url(#lobe-icons-antigravity-2-_R_0_)\"><path d=\"M15.269 7.747c1.058 4.557 5.691 7.374 10.348 6.293 4.657-1.082 7.575-5.653 6.516-10.21-1.058-4.556-5.691-7.374-10.348-6.292-4.657 1.082-7.575 5.653-6.516 10.21z\" fill=\"#FC413D\"></path></g><g filter=\"url(#lobe-icons-antigravity-3-_R_0_)\"><path d=\"M-12.443 10.804c1.338 4.703 7.36 7.11 13.453 5.378 6.092-1.733 9.947-6.95 8.61-11.652C8.282-.173 2.26-2.58-3.833-.848-9.925.884-13.78 6.1-12.443 10.804z\" fill=\"#00B95C\"></path></g><g filter=\"url(#lobe-icons-antigravity-4-_R_0_)\"><path d=\"M-12.443 10.804c1.338 4.703 7.36 7.11 13.453 5.378 6.092-1.733 9.947-6.95 8.61-11.652C8.282-.173 2.26-2.58-3.833-.848-9.925.884-13.78 6.1-12.443 10.804z\" fill=\"#00B95C\"></path></g><g filter=\"url(#lobe-icons-antigravity-5-_R_0_)\"><path d=\"M-7.608 14.703c3.352 3.424 9.126 3.208 12.896-.483 3.77-3.69 4.108-9.459.756-12.883C2.69-2.087-3.083-1.871-6.853 1.82c-3.77 3.69-4.108 9.458-.755 12.883z\" fill=\"#00B95C\"></path></g><g filter=\"url(#lobe-icons-antigravity-6-_R_0_)\"><path d=\"M9.932 27.617c1.04 4.482 5.384 7.303 9.7 6.3 4.316-1.002 6.971-5.448 5.93-9.93-1.04-4.483-5.384-7.304-9.7-6.301-4.316 1.002-6.971 5.448-5.93 9.93z\" fill=\"#3186FF\"></path></g><g filter=\"url(#lobe-icons-antigravity-7-_R_0_)\"><path d=\"M2.572-8.185C.392-3.329 2.778 2.472 7.9 4.771c5.122 2.3 11.042.227 13.222-4.63 2.18-4.855-.205-10.656-5.327-12.955-5.122-2.3-11.042-.227-13.222 4.63z\" fill=\"#FBBC04\"></path></g><g filter=\"url(#lobe-icons-antigravity-8-_R_0_)\"><path d=\"M-3.267 38.686c-5.277-2.072 3.742-19.117 5.984-24.83 2.243-5.712 8.34-8.664 13.616-6.592 5.278 2.071 11.533 13.482 9.29 19.195-2.242 5.713-23.613 14.298-28.89 12.227z\" fill=\"#3186FF\"></path></g><g filter=\"url(#lobe-icons-antigravity-9-_R_0_)\"><path d=\"M28.71 17.471c-1.413 1.649-5.1.808-8.236-1.878-3.135-2.687-4.531-6.201-3.118-7.85 1.412-1.649 5.1-.808 8.235 1.878s4.532 6.2 3.119 7.85z\" fill=\"#749BFF\"></path></g><g filter=\"url(#lobe-icons-antigravity-10-_R_0_)\"><path d=\"M18.163 9.077c5.81 3.93 12.502 4.19 14.946.577 2.443-3.612-.287-9.727-6.098-13.658-5.81-3.931-12.502-4.19-14.946-.577-2.443 3.612.287 9.727 6.098 13.658z\" fill=\"#FC413D\"></path></g><g filter=\"url(#lobe-icons-antigravity-11-_R_0_)\"><path d=\"M-.915 2.684c-1.44 3.473-.97 6.967 1.05 7.804 2.02.837 4.824-1.3 6.264-4.772 1.44-3.473.97-6.967-1.05-7.804-2.02-.837-4.824 1.3-6.264 4.772z\" fill=\"#FFEE48\"></path></g></g><defs><filter color-interpolation-filters=\"sRGB\" filterUnits=\"userSpaceOnUse\" height=\"17.587\" id=\"lobe-icons-antigravity-1-_R_0_\" width=\"19.838\" x=\"-3.288\" y=\"-11.917\"><feFlood flood-opacity=\"0\" result=\"BackgroundImageFix\"></feFlood><feBlend in=\"SourceGraphic\" in2=\"BackgroundImageFix\" result=\"shape\"></feBlend><feGaussianBlur result=\"effect1_foregroundBlur_977_115\" stdDeviation=\"1.117\"></feGaussianBlur></filter><filter color-interpolation-filters=\"sRGB\" filterUnits=\"userSpaceOnUse\" height=\"38.565\" id=\"lobe-icons-antigravity-2-_R_0_\" width=\"38.9\" x=\"4.251\" y=\"-13.493\"><feFlood flood-opacity=\"0\" result=\"BackgroundImageFix\"></feFlood><feBlend in=\"SourceGraphic\" in2=\"BackgroundImageFix\" result=\"shape\"></feBlend><feGaussianBlur result=\"effect1_foregroundBlur_977_115\" stdDeviation=\"5.4\"></feGaussianBlur></filter><filter color-interpolation-filters=\"sRGB\" filterUnits=\"userSpaceOnUse\" height=\"36.517\" id=\"lobe-icons-antigravity-3-_R_0_\" width=\"40.955\" x=\"-21.889\" y=\"-10.592\"><feFlood flood-opacity=\"0\" result=\"BackgroundImageFix\"></feFlood><feBlend in=\"SourceGraphic\" in2=\"BackgroundImageFix\" result=\"shape\"></feBlend><feGaussianBlur result=\"effect1_foregroundBlur_977_115\" stdDeviation=\"4.591\"></feGaussianBlur></filter><filter color-interpolation-filters=\"sRGB\" filterUnits=\"userSpaceOnUse\" height=\"36.517\" id=\"lobe-icons-antigravity-4-_R_0_\" width=\"40.955\" x=\"-21.889\" y=\"-10.592\"><feFlood flood-opacity=\"0\" result=\"BackgroundImageFix\"></feFlood><feBlend in=\"SourceGraphic\" in2=\"BackgroundImageFix\" result=\"shape\"></feBlend><feGaussianBlur result=\"effect1_foregroundBlur_977_115\" stdDeviation=\"4.591\"></feGaussianBlur></filter><filter color-interpolation-filters=\"sRGB\" filterUnits=\"userSpaceOnUse\" height=\"36.595\" id=\"lobe-icons-antigravity-5-_R_0_\" width=\"36.632\" x=\"-19.099\" y=\"-10.278\"><feFlood flood-opacity=\"0\" result=\"BackgroundImageFix\"></feFlood><feBlend in=\"SourceGraphic\" in2=\"BackgroundImageFix\" result=\"shape\"></feBlend><feGaussianBlur result=\"effect1_foregroundBlur_977_115\" stdDeviation=\"4.591\"></feGaussianBlur></filter><filter color-interpolation-filters=\"sRGB\" filterUnits=\"userSpaceOnUse\" height=\"34.087\" id=\"lobe-icons-antigravity-6-_R_0_\" width=\"33.533\" x=\".981\" y=\"8.758\"><feFlood flood-opacity=\"0\" result=\"BackgroundImageFix\"></feFlood><feBlend in=\"SourceGraphic\" in2=\"BackgroundImageFix\" result=\"shape\"></feBlend><feGaussianBlur result=\"effect1_foregroundBlur_977_115\" stdDeviation=\"4.363\"></feGaussianBlur></filter><filter color-interpolation-filters=\"sRGB\" filterUnits=\"userSpaceOnUse\" height=\"35.276\" id=\"lobe-icons-antigravity-7-_R_0_\" width=\"35.978\" x=\"-6.143\" y=\"-21.659\"><feFlood flood-opacity=\"0\" result=\"BackgroundImageFix\"></feFlood><feBlend in=\"SourceGraphic\" in2=\"BackgroundImageFix\" result=\"shape\"></feBlend><feGaussianBlur result=\"effect1_foregroundBlur_977_115\" stdDeviation=\"3.954\"></feGaussianBlur></filter><filter color-interpolation-filters=\"sRGB\" filterUnits=\"userSpaceOnUse\" height=\"46.523\" id=\"lobe-icons-antigravity-8-_R_0_\" width=\"45.114\" x=\"-11.96\" y=\"-.46\"><feFlood flood-opacity=\"0\" result=\"BackgroundImageFix\"></feFlood><feBlend in=\"SourceGraphic\" in2=\"BackgroundImageFix\" result=\"shape\"></feBlend><feGaussianBlur result=\"effect1_foregroundBlur_977_115\" stdDeviation=\"3.531\"></feGaussianBlur></filter><filter color-interpolation-filters=\"sRGB\" filterUnits=\"userSpaceOnUse\" height=\"24.054\" id=\"lobe-icons-antigravity-9-_R_0_\" width=\"25.094\" x=\"10.485\" y=\".58\"><feFlood flood-opacity=\"0\" result=\"BackgroundImageFix\"></feFlood><feBlend in=\"SourceGraphic\" in2=\"BackgroundImageFix\" result=\"shape\"></feBlend><feGaussianBlur result=\"effect1_foregroundBlur_977_115\" stdDeviation=\"3.159\"></feGaussianBlur></filter><filter color-interpolation-filters=\"sRGB\" filterUnits=\"userSpaceOnUse\" height=\"30.007\" id=\"lobe-icons-antigravity-10-_R_0_\" width=\"33.508\" x=\"5.833\" y=\"-12.467\"><feFlood flood-opacity=\"0\" result=\"BackgroundImageFix\"></feFlood><feBlend in=\"SourceGraphic\" in2=\"BackgroundImageFix\" result=\"shape\"></feBlend><feGaussianBlur result=\"effect1_foregroundBlur_977_115\" stdDeviation=\"2.669\"></feGaussianBlur></filter><filter color-interpolation-filters=\"sRGB\" filterUnits=\"userSpaceOnUse\" height=\"26.151\" id=\"lobe-icons-antigravity-11-_R_0_\" width=\"22.194\" x=\"-8.355\" y=\"-8.876\"><feFlood flood-opacity=\"0\" result=\"BackgroundImageFix\"></feFlood><feBlend in=\"SourceGraphic\" in2=\"BackgroundImageFix\" result=\"shape\"></feBlend><feGaussianBlur result=\"effect1_foregroundBlur_977_115\" stdDeviation=\"3.303\"></feGaussianBlur></filter></defs></svg>" },
};

// ── The sign-in pages wear the landing page's own clothes ──────────────────
// They load the site's stylesheets (palette, landing panel, 3D logo) and use the
// landing's markup: the turning logo and the title on the page's axis, then the
// big rounded panel with its header band and pill controls. js/theme.js runs
// first, so the reader's mode (Avocado or Chrome) is on before the first paint.
// Keep these versions in step with index.html.
const SITE_ASSETS = `
        <script src="/js/theme.js?v=1"></script>
        <link rel="stylesheet" href="/tokens.css?v=2.4">
        <link rel="stylesheet" href="/index-styles.css?v=4.7">
        <link rel="stylesheet" href="/loader.css?v=3">
        <script src="/js/app/loader.js?v=2"></script>`;

function escText(s) {
  return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

// What the landing's panel does not have: the pair of app marks, the password's
// SHOW key, the error line, the small print and a box for a long address.
const CONNECT_CSS = `
        .oa-pair { display: flex; align-items: center; justify-content: center; gap: 10px; }
        .oa-tile, .oa-mark { width: 66px; height: 56px; flex: none; }
        /* the AI app's mark on its own tile, shaped like our logo (rx 26 of 116) */
        .oa-tile {
          display: grid; place-items: center;
          border-radius: 15px;
          border: var(--lp-line) solid var(--c3);
          box-shadow: 0 3px 0 color-mix(in srgb, var(--c3) 22%, transparent);
        }
        .oa-tile svg { width: 32px; height: 32px; display: block; }
        .oa-link { display: flex; align-items: center; gap: 6px; flex: 0 1 96px; min-width: 40px; }
        .oa-link i { flex: 1; height: 4px; background: radial-gradient(circle, var(--c3) 0 1.6px, transparent 2.2px) 0 50% / 8px 4px repeat-x; opacity: .7; }
        .oa-link b {
          width: 28px; height: 28px; flex: none; border-radius: 50%;
          display: grid; place-items: center;
          border: var(--lp-line) solid var(--c3); background: var(--c1); color: var(--c3);
        }
        .oa-link b svg { width: 14px; height: 14px; }
        .oa-sub { margin: 0; text-align: center; font-family: var(--font-mono); font-size: 13px; line-height: 1.55; color: var(--text-muted); }
        .oa-sub strong { color: var(--c3); font-weight: 400; font-family: var(--font-sans); letter-spacing: .04em; }
        #credentials-group { display: flex; flex-direction: column; gap: var(--lp-g); }
        .oa-session { display: none; }
        .oa-session.on { display: flex; }
        .oa-pass { position: relative; }
        body.landing-page .oa-pass .auth-input { padding: 0 92px; }   /* both sides, so the text stays on the axis like the other pills */
        .password-toggle {
          position: absolute; right: 7px; top: 50%; translate: 0 -50%;
          height: calc(var(--lp-h) - 16px); padding: 0 14px;
          border-radius: 999px; border: 1.5px solid var(--border-medium);
          background: transparent; color: var(--c3); cursor: pointer;
          font-family: var(--font-mono); font-size: 12px; letter-spacing: .12em;
        }
        .password-toggle:hover { background: color-mix(in srgb, var(--c3) 10%, transparent); }
        .oa-err {
          margin: 0; padding: 11px 16px; text-align: center;
          border-radius: calc(var(--lp-h) / 2);
          border: var(--lp-line) dashed color-mix(in srgb, var(--c4) 60%, transparent);
          color: var(--c4); font-family: var(--font-mono); font-size: 12.5px; letter-spacing: .06em; text-transform: uppercase;
        }
        .oa-code {
          margin: 0; padding: 10px 16px; border-radius: 18px;
          border: 1.5px dashed var(--border-medium); background: var(--c1);
          font-family: var(--font-mono); font-size: 12px; line-height: 1.5; color: var(--c3);
          overflow-wrap: anywhere; text-align: left; user-select: text; -webkit-user-select: text;
        }
        .oa-foot { margin: 0; text-align: center; font-family: var(--font-mono); font-size: 11px; letter-spacing: .14em; text-transform: uppercase; color: var(--text-muted); }
        .oa-foot a { color: var(--c3); }
        body.landing-page a.auth-btn { display: flex; align-items: center; justify-content: center; }
        .spinner {
          display: inline-block; width: 14px; height: 14px; border-radius: 50%;
          border: 2px solid color-mix(in srgb, var(--c1) 40%, transparent); border-top-color: var(--c1);
          animation: oaSpin .8s linear infinite;
        }
        @keyframes oaSpin { to { transform: rotate(360deg); } }
        @media (prefers-reduced-motion: reduce) { .spinner { animation-duration: 2.4s; } }`;

// One page in the landing's layout: the turning logo and the title, then the panel.
function brandPage(title, panel, extraHead = '') {
  return `<!DOCTYPE html>
      <html lang="en">
      <head>
        <meta charset="UTF-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <title>${title}</title>
        <link rel="icon" type="image/svg+xml" href="/logo.svg">
        <link rel="icon" type="image/svg+xml" href="/favicon.svg">
        <link rel="apple-touch-icon" href="/apple-touch-icon.png">${SITE_ASSETS}
        <style>${CONNECT_CSS}</style>${extraHead}
      </head>
      <body class="landing-page">
        <div class="bg"></div>
        <div class="noise"></div>
        <div class="scanlines"></div>
        <div class="landing-wrapper">
          <div class="auth-container">
            <div class="auth-brand-left">
              <div data-mxl="" role="img" aria-label="Mr. Capsules"></div>
              <script>MxLoader.hydrate(document.querySelector('.auth-brand-left'));</script>
              <h1 class="auth-brand-title">Mr. Capsules</h1>
            </div>
            <div class="auth-box">
              ${panel}
            </div>
          </div>
          <div class="credit-footer">Maintained by Mr. Capsules Community</div>
        </div>
      </body>
      </html>`;
}

// A message in that panel (errors): a header, one line, an optional detail
// (already-escaped text, e.g. an address), and a way back home.
function messagePage(title, heading, text, detail = '') {
  return brandPage(title, `
              <div class="auth-title">${heading}</div>
              <p class="oa-sub">${text}</p>
              ${detail ? `<p class="oa-code">${detail}</p>` : ''}
              <a class="auth-btn" href="/">BACK TO MR. CAPSULES</a>`);
}

// Our own game signs players in here. One exact address, and only over https.
const GAME_CLIENT_ID = 'january-game';
const GAME_REDIRECT_URI = 'https://jagajanuari.vercel.app/api/mrc';
export function isGameRedirect(uri) {
  return uri === GAME_REDIRECT_URI;
}

// Who does this access token belong to? Only an id and a display name, never the email.
// With ?revoke=1 the token stops working in the same request: a client that only needs
// the identity should not keep a key to the whole account.
export async function handleUserinfo(req, res, supabaseUrl, serviceKey) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'GET') return res.status(405).json({ error: 'invalid_request' });
  const token = /^Bearer (mrc_at_[0-9a-f]{64})$/.exec(req.headers.authorization || '')?.[1];
  if (!token) return res.status(401).json({ error: 'invalid_token' });
  if (!serviceKey) return res.status(500).json({ error: 'server_error' });
  const headers = { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` };
  try {
    const row = `${supabaseUrl}/rest/v1/oauth_tokens?access_token=eq.${token}`;
    const found = await fetch(`${row}&revoked=eq.false&select=user_id,expires_at`, { headers });
    if (!found.ok) return res.status(502).json({ error: 'server_error' });
    const record = (await found.json())[0];
    if (!record || new Date(record.expires_at) < new Date()) return res.status(401).json({ error: 'invalid_token' });
    if (new URL(req.url, 'https://x').searchParams.get('revoke') === '1') {
      const done = await fetch(row, { method: 'PATCH', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify({ revoked: true }) });
      if (!done.ok) return res.status(502).json({ error: 'server_error' });
    }
    const userRes = await fetch(`${supabaseUrl}/auth/v1/admin/users/${encodeURIComponent(record.user_id)}`, { headers });
    if (!userRes.ok) return res.status(401).json({ error: 'invalid_token' });
    const meta = (await userRes.json()).user_metadata || {};
    return res.status(200).json({ sub: record.user_id, name: String(meta.username || meta.full_name || 'Student').slice(0, 48) });
  } catch (e) {
    return res.status(502).json({ error: 'server_error' });
  }
}

export default async function handler(req, res) {
  const host = req.headers['x-forwarded-host'] || req.headers.host || 'mr-capsules.vercel.app';
  const SUPABASE_URL = 'https://hdhvrlkizorscvehttzd.supabase.co';
  const SB_SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const issuer = `https://${host}`;

  function isOriginAllowed(origin) {
    if (!origin) return true;
    let h;
    try { h = new URL(origin).hostname.toLowerCase(); } catch (e) { return false; }
    const isOrSub = (d) => h === d || h.endsWith('.' + d);
    return (
      ['claude.ai', 'anthropic.com', 'openai.com', 'chatgpt.com', 'oaistatic.com',
       'oaiusercontent.com', 'antigravity.google', 'google.com', 'localhost'].some(isOrSub) ||
      h === 'mr-capsules.vercel.app' ||
      h === '127.0.0.1'
    );
  }

  const requestOrigin = req.headers.origin || '';
  if (requestOrigin && isOriginAllowed(requestOrigin)) {
    res.setHeader('Access-Control-Allow-Origin', requestOrigin);
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Vary', 'Origin');
  } else {
    res.setHeader('Access-Control-Allow-Origin', '*');
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, Accept');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  // Helper for HTML escaping
  function escHtml(s) {
    return String(s || '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
  }

  const url = new URL(req.url, `https://${host}`);

  if (url.searchParams.get('action') === 'userinfo' || url.pathname === '/api/userinfo') {
    return handleUserinfo(req, res, SUPABASE_URL, SB_SERVICE_KEY);
  }

  // RFC 7591 Dynamic Client Registration Endpoint
  if (req.url && (req.url.includes('/register') || url.searchParams.get('action') === 'register' || (req.method === 'POST' && req.body && req.body.client_name))) {
    return handleClientRegistration(req, res, SUPABASE_URL, SB_SERVICE_KEY);
  }

  // RFC 8414 & OpenID Connect Discovery Metadata
  if (req.url && (req.url.includes('oauth-authorization-server') || req.url.includes('openid-configuration'))) {
    return res.status(200).json({
      issuer,
      authorization_endpoint: `${issuer}/authorize`,
      token_endpoint: `${issuer}/token`,
      registration_endpoint: `${issuer}/register`,
      userinfo_endpoint: `${issuer}/api/userinfo`,
      response_types_supported: ["code"],
      grant_types_supported: ["authorization_code", "refresh_token"],
      subject_types_supported: ["public"],
      id_token_signing_alg_values_supported: ["HS256", "RS256"],
      claims_supported: ["sub", "iss", "aud", "exp", "iat", "email", "name"],
      code_challenge_methods_supported: ["S256"],
      token_endpoint_auth_methods_supported: ["none", "client_secret_post"],
      scopes_supported: ["mcp", "openid", "profile", "email"],
      logo_uri: `${issuer}/logo.png`,
      icon_uri: `${issuer}/logo.png`,
      logo_url: `${issuer}/logo.png`,
      icon_url: `${issuer}/logo.png`,
      service_documentation: `${issuer}/docs#docsMcp`,
      client_name: "Mr. Capsules",
      name: "Mr. Capsules"
    });
  }

  // Parse OAuth query parameters
  const redirectUri = url.searchParams.get('redirect_uri');
  const state = url.searchParams.get('state') || '';
  const responseType = url.searchParams.get('response_type') || 'code';
  const clientId = url.searchParams.get('client_id') || 'claude-mcp-client';
  const codeChallenge = url.searchParams.get('code_challenge') || '';
  const codeChallengeMethod = url.searchParams.get('code_challenge_method') || 'S256';
  const resourceParam = url.searchParams.get('resource') || `${issuer}/api/mcp`;
  const canonicalResource = canonicalizeUrl(resourceParam);

  if (!redirectUri) {
    return res.status(400).send(messagePage('Sign-in error | Mr. Capsules', 'MISSING REDIRECT',
      'This page signs AI apps like Claude in to Mr. Capsules. Start from your AI app.'));
  }

  function isAllowedRedirectUri(uri) {
    if (!uri || typeof uri !== 'string') return false;
    const trimmed = uri.trim();

    // Support custom desktop application URI schemes
    if (/^(chatgpt|openai|claude|vscode|cursor|antigravity|gemini):\/\//i.test(trimmed)) {
      return true;
    }

    try {
      const parsed = new URL(trimmed);
      const host = parsed.hostname.toLowerCase();
      const protocol = parsed.protocol.toLowerCase();

      if (protocol !== 'http:' && protocol !== 'https:') {
        return false;
      }

      if (
        host === 'localhost' ||
        host === '127.0.0.1' ||
        host.endsWith('.localhost') ||
        host.endsWith('.local')
      ) {
        return true;
      }

      if (
        host === 'chatgpt.com' ||
        host.endsWith('.chatgpt.com') ||
        host === 'openai.com' ||
        host.endsWith('.openai.com') ||
        host === 'claude.ai' ||
        host.endsWith('.claude.ai') ||
        host === 'anthropic.com' ||
        host.endsWith('.anthropic.com') ||
        host === 'antigravity.google' ||
        host.endsWith('.antigravity.google') ||
        host === 'google.com' ||
        host.endsWith('.google.com') ||
        host === 'gemini.google.com' ||
        host === 'mr-capsules.vercel.app' ||
        isGameRedirect(trimmed)
      ) {
        return true;
      }

      return false;
    } catch (e) {
      return false;
    }
  }

  // The game's client id and its address only go together.
  if (!isAllowedRedirectUri(redirectUri) || isGameRedirect(redirectUri) !== (clientId === GAME_CLIENT_ID)) {
    return res.status(400).send(messagePage('Sign-in error | Mr. Capsules', 'NOT ALLOWED',
      "This app's return address isn't on the allowed list.", escHtml(redirectUri)));
  }

  let errorMessage = '';

  // Handle POST submit (User Approval / Authentication)
  if (req.method === 'POST') {
    let body = req.body;
    if (Buffer.isBuffer(body)) {
      body = body.toString('utf-8');
    }
    if (typeof body === 'string') {
      const trimmed = body.trim();
      if (trimmed.startsWith('{')) {
        try { body = JSON.parse(trimmed); } catch(e) {}
      }
      if (typeof body === 'string') {
        try {
          const params = new URLSearchParams(trimmed);
          const parsed = Object.fromEntries(params.entries());
          if (Object.keys(parsed).length > 0 && parsed[Object.keys(parsed)[0]] !== '') {
            body = parsed;
          } else {
            try { body = JSON.parse(trimmed); } catch(err) {}
          }
        } catch(e) {
          try { body = JSON.parse(trimmed); } catch(err) {}
        }
      }
    }
    body = body || {};
    const email = (body.email || body.user_email || '').trim();
    const password = (body.password || '').trim();
    const sessionToken = (body.session_token || body.access_token || '').trim();

    let authenticatedUser = null;

    const ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY || 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImhkaHZybGtpem9yc2N2ZWh0dHpkIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzcyNjMwNzIsImV4cCI6MjA5MjgzOTA3Mn0.m6L3oEVAfyp2TjYmBCfDRo_30rdsWLEsGVZzRZIy3MU';

    // 1. Try active session token verification if provided
    if (sessionToken) {
      try {
        const userRes = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
          headers: {
            'apikey': SB_SERVICE_KEY || ANON_KEY,
            'Authorization': `Bearer ${sessionToken}`
          }
        });
        if (userRes.ok) {
          authenticatedUser = await userRes.json();
        }
      } catch(e) {}
    }

    // 2. Fall back to password authentication if not authenticated by session token
    if (!authenticatedUser && email && password) {
      let targetEmail = email.toLowerCase().trim();

      // Auto-resolve username to email if no @ symbol
      if (!targetEmail.includes('@') && SB_SERVICE_KEY) {
        try {
          const uRes = await fetch(`${SUPABASE_URL}/auth/v1/admin/users?per_page=1000`, {
            headers: { 'apikey': SB_SERVICE_KEY, 'Authorization': `Bearer ${SB_SERVICE_KEY}` }
          });
          if (uRes.ok) {
            const uData = await uRes.json();
            const matched = (uData.users || []).find(u =>
              (u.user_metadata?.username && u.user_metadata.username.toLowerCase() === targetEmail) ||
              (u.user_metadata?.full_name && u.user_metadata.full_name.toLowerCase() === targetEmail) ||
              (u.email && u.email.toLowerCase().startsWith(targetEmail + '@'))
            );
            if (matched) targetEmail = matched.email;
          }
        } catch(e) {}
      }

      try {
        let authRes = await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=password`, {
          method: 'POST',
          headers: {
            'apikey': ANON_KEY,
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({ email: targetEmail, password })
        });

        if (!authRes.ok && SB_SERVICE_KEY) {
          authRes = await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=password`, {
            method: 'POST',
            headers: {
              'apikey': SB_SERVICE_KEY,
              'Content-Type': 'application/json'
            },
            body: JSON.stringify({ email: targetEmail, password })
          });
        }

        if (authRes.ok) {
          const authData = await authRes.json();
          authenticatedUser = authData.user;
        } else {
          const authErr = await authRes.json();
          errorMessage = authErr.error_description || authErr.msg || 'Wrong email or password.';
        }
      } catch(err) {
        errorMessage = "Couldn't sign in: " + err.message;
      }
    }

    // Explicitly reject guest accounts from OAuth authorization
    if (authenticatedUser) {
      const uEmail = (authenticatedUser.email || email).toLowerCase().trim();
      const isGuest = uEmail.startsWith('guest_') || /^guest_\d+_\d+@/i.test(uEmail) || authenticatedUser.user_metadata?.is_guest === true;
      if (isGuest) {
        errorMessage = "Guest accounts can't connect apps. Sign in with your own account.";
        authenticatedUser = null;
      }
    }

    if (authenticatedUser && SB_SERVICE_KEY) {
      // Generate single-use authorization code (valid 10 mins)
      const code = `mrc_code_${crypto.randomBytes(24).toString('hex')}`;
      const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString();
      const userEmail = authenticatedUser.email || email;
      let userId = authenticatedUser.id && String(authenticatedUser.id).includes('-') ? authenticatedUser.id : null;
      if (!userId && userEmail && SB_SERVICE_KEY) {
        try {
          const uRes = await fetch(`${SUPABASE_URL}/auth/v1/admin/users?per_page=1000`, {
            headers: { 'apikey': SB_SERVICE_KEY, 'Authorization': `Bearer ${SB_SERVICE_KEY}` }
          });
          if (uRes.ok) {
            const uData = await uRes.json();
            const matched = (uData.users || []).find(u => u.email === userEmail);
            if (matched) userId = matched.id;
          }
        } catch(e) {}
      }
      if (!userId) {
        // Never bind a code to a fallback identity
        return res.status(500).send("Couldn't find your account. Try again.");
      }

      // Save code in Supabase oauth_codes with canonical resource
      const saveRes = await fetch(`${SUPABASE_URL}/rest/v1/oauth_codes`, {
        method: 'POST',
        headers: {
          'apikey': SB_SERVICE_KEY,
          'Authorization': `Bearer ${SB_SERVICE_KEY}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          code,
          client_id: clientId,
          user_id: userId,
          user_email: userEmail,
          redirect_uri: redirectUri,
          resource: canonicalResource,
          code_challenge: codeChallenge,
          code_challenge_method: codeChallengeMethod,
          expires_at: expiresAt
        })
      });

      if (!saveRes.ok) {
        const errText = await saveRes.text();
        console.error(`[OAuth Code Save Error] status=${saveRes.status} body=${errText}`);
        return res.status(500).send(messagePage('Server error | Mr. Capsules', 'SERVER ERROR',
          "Couldn't issue the sign-in code. Try again.", escHtml(errText)));
      }

      // Structured Server-Side Logging for correlation
      console.log(`[OAuth Auth Code Issued] timestamp="${new Date().toISOString()}" iss="${issuer}" aud="${canonicalResource}" sub="${userEmail}" client_id="${clientId}" code="${code.slice(0, 15)}..."`);

      // Redirect back to Claude.ai auth_callback
      const callbackUrl = new URL(redirectUri);
      callbackUrl.searchParams.set('code', code);
      if (state) callbackUrl.searchParams.set('state', state);

      res.writeHead(302, { Location: callbackUrl.toString() });
      return res.end();
    } else if (!errorMessage) {
      if (sessionToken && !password) {
        errorMessage = 'Your session expired. Enter your password.';
      } else if (!password) {
        errorMessage = 'Enter your password.';
      } else {
        errorMessage = 'Check your email and password.';
      }
    }
  }

  // Render modern Mr. Capsules User Login Page with Session Auto-Detection
  const actionUrl = `/authorize?client_id=${encodeURIComponent(clientId)}&redirect_uri=${encodeURIComponent(redirectUri)}&state=${encodeURIComponent(state)}&code_challenge=${encodeURIComponent(codeChallenge)}&code_challenge_method=${encodeURIComponent(codeChallengeMethod)}&resource=${encodeURIComponent(canonicalResource)}`;

  // Which AI app is asking: its name and its own mark on the page
  const ruri = redirectUri || '';
  let rProtocol = '';
  let rHost = '';
  try {
    const parsedRedirect = new URL(ruri);
    rProtocol = parsedRedirect.protocol.toLowerCase();
    rHost = parsedRedirect.hostname.toLowerCase();
  } catch {
    // Non-standard or missing redirect URI; fall back to clientId matching
  }
  const matchesDomain = (host, domain) => host === domain || host.endsWith('.' + domain);
  const isGemini = clientId.includes('gemini') || rProtocol === 'gemini:' || matchesDomain(rHost, 'gemini.google.com');
  const isAntigravity = !isGemini && (clientId.includes('antigravity') || rProtocol === 'antigravity:' || matchesDomain(rHost, 'antigravity.google'));
  const isChatGPT = !isGemini && !isAntigravity && (matchesDomain(rHost, 'openai.com') || matchesDomain(rHost, 'chatgpt.com') || clientId.includes('chatgpt') || clientId.includes('openai'));
  const isClaude = !isGemini && !isAntigravity && !isChatGPT && (clientId.includes('claude') || matchesDomain(rHost, 'claude.ai'));
  const app = isGemini ? AI_APPS.gemini : isAntigravity ? AI_APPS.antigravity : isChatGPT ? AI_APPS.chatgpt : isClaude ? AI_APPS.claude : null;
  const isGame = clientId === GAME_CLIENT_ID;
  const clientDisplayName = isGame ? 'Jaga Januari' : app ? app.name : 'your AI app';
  const appTile = app
    ? `<span class="oa-tile" role="img" aria-label="${escHtml(app.name)}" style="background:${app.tile};${isChatGPT ? 'color:#000;' : ''}">${app.svg}</span>`
    : `<span class="oa-tile" role="img" aria-label="AI app" style="background:var(--c1);color:var(--c3);"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="7" width="16" height="12" rx="3"/><path d="M12 7V4M9 12h.01M15 12h.01M9 16h6"/></svg></span>`;

  const html = brandPage(`Connect ${escHtml(clientDisplayName)} | Mr. Capsules`, `
              <div class="auth-title">CONNECT</div>

              <div class="oa-pair">
                ${appTile}
                <span class="oa-link" aria-hidden="true"><i></i><b><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M10 14a4 4 0 0 0 5.66 0l3-3a4 4 0 0 0-5.66-5.66l-1 1"/><path d="M14 10a4 4 0 0 0-5.66 0l-3 3a4 4 0 0 0 5.66 5.66l1-1"/></svg></b><i></i></span>
                <img class="oa-mark" src="/logo.svg" alt="Mr. Capsules">
              </div>
              <p class="oa-sub">${isGame ? `Sign in to <strong>${escHtml(clientDisplayName)}</strong>. The game only sees your username.` : `Give <strong>${escHtml(clientDisplayName)}</strong> access to your modules, tasks and DoctorTablet vault.`}</p>

              ${errorMessage ? `<p class="oa-err" role="alert">${escHtml(errorMessage)}</p>` : ''}

              <form id="auth-form" class="auth-form" method="POST" action="${actionUrl}">
                <input type="hidden" id="session_token" name="session_token" value="">

                <!-- one-tap approve: shown when this browser already has a session -->
                <div id="session-detected-box" class="lp-session-card oa-session">
                  <div class="lp-avatar" id="detected-user-initial">M</div>
                  <div class="lp-session-meta">
                    <div class="lp-username" id="detected-user-name">STUDENT</div>
                    <div class="lp-email" id="detected-user-email"></div>
                  </div>
                  <div class="lp-badge">SIGNED IN</div>
                </div>

                <!-- email and password: hidden while a session is used -->
                <div id="credentials-group">
                  <input type="text" class="auth-input" id="email" name="email" placeholder="EMAIL OR USERNAME" aria-label="Email or username" required autocomplete="username" autocapitalize="none" autocorrect="off" spellcheck="false" inputmode="email">
                  <div class="oa-pass">
                    <input type="password" class="auth-input" id="password" name="password" placeholder="PASSWORD" aria-label="Password" autocomplete="current-password" required autocapitalize="none" autocorrect="off" spellcheck="false">
                    <button type="button" class="password-toggle" onclick="togglePasswordVisibility()" aria-label="Show password">SHOW</button>
                  </div>
                </div>

                <button type="submit" id="submit-btn" class="auth-btn">
                  <span id="btn-text">APPROVE &amp; CONNECT</span>
                </button>

                <div id="switch-account-row" style="display:none;">
                  <button type="button" id="switch-account-btn" class="btn-text lp-link-btn lp-link-btn-u" onclick="switchToPasswordLogin()">USE ANOTHER ACCOUNT</button>
                </div>
              </form>

              <p class="oa-foot">Secured with OAuth 2.0 PKCE · <a href="/admin" target="_blank" rel="noopener">Admin panel</a></p>`, `
        <script>
          var hasError = ${JSON.stringify(!!errorMessage)};
          var sessionMode = false;

          document.addEventListener('DOMContentLoaded', function () {
            try {
              var userEmail = null, userName = null, tokenVal = null;

              for (var i = 0; i < localStorage.length; i++) {
                var key = localStorage.key(i);
                if (key && (key.includes('auth-token') || key.includes('supabase') || key.includes('sb-'))) {
                  try {
                    var data = JSON.parse(localStorage.getItem(key));
                    if (data && data.user && data.user.email) {
                      var e = data.user.email.toLowerCase();
                      if (!e.startsWith('guest_') && !(data.user.user_metadata && data.user.user_metadata.is_guest)) {
                        userEmail = data.user.email;
                        userName = data.user.user_metadata && data.user.user_metadata.username;
                        tokenVal = data.access_token || (data.currentSession && data.currentSession.access_token);
                        break;
                      }
                    }
                  } catch (err) {}
                }
              }

              if (!userEmail) {
                var stored = localStorage.getItem('mr_user_email') || localStorage.getItem('user_email');
                if (stored && !stored.toLowerCase().startsWith('guest_')) userEmail = stored;
              }

              // A session in this browser and no failed submit: one tap approves
              if (userEmail && tokenVal && !hasError) {
                sessionMode = true;
                var name = (userName || userEmail.split('@')[0] || '').toUpperCase();
                document.getElementById('session_token').value = tokenVal;
                document.getElementById('email').value = userEmail;
                document.getElementById('detected-user-email').textContent = userEmail;
                document.getElementById('detected-user-name').textContent = name;
                document.getElementById('detected-user-initial').textContent = name.charAt(0) || 'M';
                document.getElementById('session-detected-box').classList.add('on');
                document.getElementById('credentials-group').style.display = 'none';
                document.getElementById('password').removeAttribute('required');
                document.getElementById('switch-account-row').style.display = '';
              } else if (userEmail) {
                document.getElementById('email').value = userEmail;
                if (hasError) document.getElementById('password').focus();
              }

              if (!sessionMode) document.getElementById('password').setAttribute('required', 'required');
            } catch (err) {
              console.error('Session detection err:', err);
            }

            // Instant feedback on submit
            document.getElementById('auth-form').addEventListener('submit', function (e) {
              var submitBtn = document.getElementById('submit-btn');
              if (!sessionMode && !document.getElementById('password').value) {
                e.preventDefault();
                document.getElementById('password').focus();
                return;
              }
              submitBtn.disabled = true;
              submitBtn.innerHTML = '<span class="spinner"></span> <span>CONNECTING…</span>';
            });
          });

          function switchToPasswordLogin() {
            sessionMode = false;
            document.getElementById('session_token').value = '';
            document.getElementById('session-detected-box').classList.remove('on');
            document.getElementById('credentials-group').style.display = '';
            document.getElementById('switch-account-row').style.display = 'none';
            document.getElementById('password').setAttribute('required', 'required');
            document.getElementById('password').focus();
          }

          function togglePasswordVisibility() {
            var passInput = document.getElementById('password');
            var toggleBtn = document.querySelector('.password-toggle');
            var show = passInput.type === 'password';
            passInput.type = show ? 'text' : 'password';
            toggleBtn.textContent = show ? 'HIDE' : 'SHOW';
            toggleBtn.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
          }
        </script>`);

  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  return res.status(200).send(html);
}

const REGISTRATION_WINDOW_MS = 60000;
const REGISTRATION_MAX_PER_WINDOW = 30;

// Sliding-window limiter. MCP clients (Claude.ai, ChatGPT) perform RFC 7591
// Dynamic Client Registration from shared backend egress IPs on every fresh
// connect, so this must tolerate bursts instead of locking to 1 req/60s.
export function checkRegistrationRateLimit(clientIp, now = Date.now()) {
  if (!global._registerRateLimit) global._registerRateLimit = new Map();
  const store = global._registerRateLimit;

  if (!global._registerRateLimitSweptAt || now - global._registerRateLimitSweptAt > REGISTRATION_WINDOW_MS) {
    for (const [k, hits] of store) {
      const fresh = hits.filter(t => now - t < REGISTRATION_WINDOW_MS);
      if (fresh.length) store.set(k, fresh);
      else store.delete(k);
    }
    global._registerRateLimitSweptAt = now;
  }

  const key = `register_${clientIp}`;
  const hits = (store.get(key) || []).filter(t => now - t < REGISTRATION_WINDOW_MS);
  if (hits.length >= REGISTRATION_MAX_PER_WINDOW) {
    return { allowed: false, retryAfterSec: Math.max(1, Math.ceil((REGISTRATION_WINDOW_MS - (now - hits[0])) / 1000)) };
  }
  hits.push(now);
  store.set(key, hits);
  return { allowed: true, retryAfterSec: 0 };
}

async function handleClientRegistration(req, res, SUPABASE_URL, SB_SERVICE_KEY) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'invalid_request', error_description: 'Method not allowed' });
  }

  const clientIp = (req.headers['x-forwarded-for'] || '').split(',')[0].trim() || 'unknown';
  const rl = checkRegistrationRateLimit(clientIp);
  if (!rl.allowed) {
    res.setHeader('Retry-After', String(rl.retryAfterSec));
    return res.status(429).json({ error: 'rate_limit', error_description: `Too many client registrations from this address. Retry in ${rl.retryAfterSec}s.` });
  }

  let body = req.body;
  if (Buffer.isBuffer(body)) {
    body = body.toString('utf-8');
  }
  if (typeof body === 'string') {
    try { body = JSON.parse(body); } catch(e) {
      return res.status(400).json({ error: 'invalid_request', error_description: 'Invalid JSON body' });
    }
  }

  body = body || {};
  const clientName = body.client_name || 'Claude / ChatGPT MCP Client';
  const redirectUris = Array.isArray(body.redirect_uris) && body.redirect_uris.length > 0
    ? body.redirect_uris
    : ['https://claude.ai/api/mcp/auth_callback'];

  const clientId = `client_mrc_${crypto.randomBytes(16).toString('hex')}`;
  const clientSecret = `secret_mrc_${crypto.randomBytes(24).toString('hex')}`;
  const issuedAt = Math.floor(Date.now() / 1000);

  if (SB_SERVICE_KEY) {
    try {
      await fetch(`${SUPABASE_URL}/rest/v1/oauth_clients`, {
        method: 'POST',
        headers: {
          'apikey': SB_SERVICE_KEY,
          'Authorization': `Bearer ${SB_SERVICE_KEY}`,
          'Content-Type': 'application/json',
          'Prefer': 'resolution=merge-duplicates'
        },
        body: JSON.stringify({
          client_id: clientId,
          client_secret: clientSecret,
          client_name: clientName,
          redirect_uris: redirectUris,
          grant_types: ['authorization_code', 'refresh_token'],
          response_types: ['code']
        })
      });
    } catch(err) {
      // Non-fatal if table creation pending
    }
  }

  const responsePayload = {
    client_id: clientId,
    client_secret: clientSecret,
    client_id_issued_at: issuedAt,
    client_name: clientName,
    redirect_uris: redirectUris,
    grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code'],
    token_endpoint_auth_method: 'none'
  };

  return res.status(201).json(responsePayload);
}
