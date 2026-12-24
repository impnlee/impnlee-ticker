'use strict';

// An older ticker server ignores ?kind= and saves every separator image
// upload as the shared image. It also leaves the group image fields out of
// /api/headlines. Stop a group image change before it can replace the shared
// image, and tell the user to restart the server.
(function () {
  async function groupImagesSupported() {
    try {
      const response = await fetch('/api/headlines', { cache: 'no-store' });
      if (!response.ok) return false;
      const data = await response.json();
      return typeof data.breakingSeparatorImage === 'string' &&
        typeof data.manualSeparatorImage === 'string' &&
        typeof data.marketsSeparatorImage === 'string' &&
        typeof data.weatherSeparatorImage === 'string';
    } catch {
      return false;
    }
  }

  const upload = window.uploadSeparatorImage;
  const remove = window.removeSeparatorImage;

  window.uploadSeparatorImage = async function (kind) {
    if (kind && !(await groupImagesSupported())) {
      setMessage('Restart the ticker server to update it. Then try the image again.', true);
      return;
    }
    return upload(kind);
  };

  window.removeSeparatorImage = async function (kind) {
    if (kind && !(await groupImagesSupported())) {
      setMessage('Restart the ticker server to update it. Then try again.', true);
      return;
    }
    return remove(kind);
  };
})();
