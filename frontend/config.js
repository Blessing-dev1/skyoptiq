// The Worker serves the app and its API on the same HTTPS domain.
window.SKYOPTIQ_CONFIG = { backendUrl: /^https?:$/.test(location.protocol) ? location.origin : '' };
