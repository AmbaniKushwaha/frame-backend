const getCsrfToken = () =>
  document.querySelector('meta[name="csrf-token"]')?.getAttribute('content') || '';

const csrfFetchHeaders = (extra = {}) => {
  const token = getCsrfToken();
  return token ? { ...extra, 'X-CSRF-Token': token } : extra;
};

const applySystemTheme = () => {
  const root = document.documentElement;
  if ((root.dataset.theme || 'dark') !== 'system') return;
  const resolved = window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  root.dataset.resolvedTheme = resolved;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', resolved === 'dark' ? '#0b0d10' : '#f7f6f2');
};

window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', applySystemTheme);

const showStatusNotice = (text, type = 'success') => {
  if (!text) return;
  document.querySelectorAll('.notice').forEach((n) => n.remove());
  const notice = document.createElement('div');
  notice.className = `notice notice-${type}`;
  notice.setAttribute('role', 'status');
  notice.textContent = text;
  const topbar = document.querySelector('.topbar');
  if (topbar) {
    topbar.insertAdjacentElement('afterend', notice);
  } else {
    document.querySelector('main')?.prepend(notice);
  }
  window.setTimeout(() => {
    notice.classList.add('notice-hide');
    window.setTimeout(() => notice.remove(), 350);
  }, 4500);
};

try {
  const pendingFlash = sessionStorage.getItem('frame.flashSuccess');
  if (pendingFlash) {
    sessionStorage.removeItem('frame.flashSuccess');
    showStatusNotice(pendingFlash, 'success');
  }
} catch {}

document.querySelectorAll('.notice').forEach((notice) => {
  window.setTimeout(() => {
    notice.classList.add('notice-hide');
    window.setTimeout(() => notice.remove(), 350);
  }, 4500);
});

const imageInput = document.querySelector('#image-input');
const videoInput = document.querySelector('#video-input');
const postForm = document.querySelector('[data-post-form]') || imageInput?.closest('form') || videoInput?.closest('form');
const uploadFeedback = document.querySelector('.upload-feedback');

const setUploadFeedback = (message = '') => {
  if (!uploadFeedback) return;
  uploadFeedback.textContent = message;
  uploadFeedback.hidden = !message;
};

const formatDuration = (seconds) => {
  const total = Math.max(0, Math.round(seconds));
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
};

let activeMediaMode = postForm?.dataset.initialMode || (videoInput && !imageInput ? 'video' : 'image');
let selectedFiles = [];

if (imageInput) {
  const MAX_PHOTOS = 10;
  const MAX_FILE_SIZE = 8 * 1024 * 1024;
  const ALLOWED_TYPES = new Set(['image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'image/gif']);
  const ALLOWED_EXT = /\.(jpe?g|png|webp|gif)$/i;
  const existingGrid = document.querySelector('.existing-preview-grid');
  const existingCountBadge = document.querySelector('.edit-section-label span');
  const previewGrid = document.querySelector('.preview-grid:not(.existing-preview-grid)');
  const zone = imageInput.closest('.upload-zone');
  const zoneLabel = zone.querySelector('strong');
  const defaultZoneLabel = zoneLabel.textContent;
  let objectUrls = [];

  if (postForm) postForm.noValidate = true;

  const getExistingCount = () =>
    existingGrid ? existingGrid.querySelectorAll('.existing-preview-item').length : 0;

  const updateExistingState = () => {
    if (!existingGrid) return;
    const count = getExistingCount();
    existingGrid.hidden = count === 0;
    existingGrid.classList.toggle('preview-grid-single', count === 1);
    if (existingCountBadge) existingCountBadge.textContent = `${count} of ${MAX_PHOTOS}`;
  };

  const clearObjectUrls = () => {
    objectUrls.forEach((url) => URL.revokeObjectURL(url));
    objectUrls = [];
  };

  const syncInputFiles = (files) => {
    const transfer = new DataTransfer();
    files.forEach((file) => transfer.items.add(file));
    imageInput.files = transfer.files;
  };

  const isSupportedImage = (file) =>
    ALLOWED_TYPES.has(file.type) || (!file.type && ALLOWED_EXT.test(file.name));

  const renderPreviews = (files) => {
    clearObjectUrls();
    previewGrid.replaceChildren();
    if (!files.length) {
      previewGrid.hidden = true;
      previewGrid.classList.remove('preview-grid-single');
      zone.classList.remove('upload-zone-selected');
      zoneLabel.textContent = defaultZoneLabel;
      return;
    }

    previewGrid.hidden = false;
    previewGrid.classList.toggle('preview-grid-single', files.length === 1);
    zone.classList.add('upload-zone-selected');
    zoneLabel.textContent = files.length === 1 ? files[0].name : `${files.length} photos selected`;

    files.forEach((file, index) => {
      const url = URL.createObjectURL(file);
      objectUrls.push(url);

      const item = document.createElement('div');
      item.className = 'preview-item';

      const img = document.createElement('img');
      img.className = 'image-preview';
      img.src = url;
      img.alt = `Selected photo preview ${index + 1}: ${file.name}`;

      const removeButton = document.createElement('button');
      removeButton.type = 'button';
      removeButton.className = 'preview-remove';
      removeButton.setAttribute('aria-label', `Remove ${file.name}`);
      removeButton.textContent = '×';
      removeButton.addEventListener('click', () => {
        selectedFiles = selectedFiles.filter((_, fileIndex) => fileIndex !== index);
        syncInputFiles(selectedFiles);
        setUploadFeedback('');
        renderPreviews(selectedFiles);
      });

      item.append(img, removeButton);
      previewGrid.appendChild(item);
    });
  };

  const validateFiles = (files, existingCount = getExistingCount()) => {
    if (existingCount + files.length > MAX_PHOTOS) {
      return `You can upload up to ${MAX_PHOTOS} photos per post.`;
    }
    const invalidType = files.find((file) => !isSupportedImage(file));
    if (invalidType) return 'Please choose JPEG, PNG, WebP, or GIF images.';
    const oversized = files.find((file) => file.size > MAX_FILE_SIZE);
    if (oversized) return 'Images must be 8 MB or smaller.';
    return '';
  };

  const handleFiles = (fileList) => {
    const incoming = Array.from(fileList || []);
    if (!incoming.length) return;

    const nextFiles = [...selectedFiles];
    for (const file of incoming) {
      const alreadySelected = nextFiles.some(
        (existing) =>
          existing.name === file.name &&
          existing.size === file.size &&
          existing.lastModified === file.lastModified,
      );
      if (!alreadySelected) nextFiles.push(file);
    }

    const error = validateFiles(nextFiles);
    if (error) {
      syncInputFiles(selectedFiles);
      setUploadFeedback(error);
      return;
    }

    selectedFiles = nextFiles;
    setUploadFeedback('');
    syncInputFiles(selectedFiles);
    renderPreviews(selectedFiles);
  };

  if (existingGrid) {
    existingGrid.querySelectorAll('.existing-preview-item').forEach((item) => {
      item.querySelector('.preview-remove')?.addEventListener('click', () => {
        item.remove();
        updateExistingState();
        setUploadFeedback('');
      });

      item.querySelector('.preview-replace')?.addEventListener('click', () => {
        const picker = document.createElement('input');
        picker.type = 'file';
        picker.accept = imageInput.accept;
        picker.addEventListener('change', () => {
          const [replacement] = picker.files;
          if (!replacement) return;
          const nextFiles = [...selectedFiles, replacement];
          const error = validateFiles(nextFiles, getExistingCount() - 1);
          if (error) {
            setUploadFeedback(error);
            return;
          }
          item.remove();
          updateExistingState();
          setUploadFeedback('');
          selectedFiles = nextFiles;
          syncInputFiles(selectedFiles);
          renderPreviews(selectedFiles);
        });
        picker.click();
      });
    });
  }

  imageInput.clearSelection = () => {
    selectedFiles = [];
    imageInput.value = '';
    renderPreviews([]);
  };

  imageInput.addEventListener('change', () => handleFiles(imageInput.files));
  ['dragenter', 'dragover'].forEach((eventName) => zone.addEventListener(eventName, (event) => {
    event.preventDefault();
    zone.classList.add('dragging');
  }));
  ['dragleave', 'drop'].forEach((eventName) => zone.addEventListener(eventName, (event) => {
    event.preventDefault();
    zone.classList.remove('dragging');
  }));
  zone.addEventListener('drop', (event) => handleFiles(event.dataTransfer.files));
}

if (videoInput) {
  const MAX_VIDEO_SIZE = 50 * 1024 * 1024;
  const MAX_VIDEO_DURATION = 90;
  const ALLOWED_VIDEO_TYPES = new Set(['video/mp4', 'video/webm']);
  const ALLOWED_VIDEO_EXT = /\.(mp4|webm)$/i;
  const zone = videoInput.closest('.upload-zone');
  const zoneLabel = zone.querySelector('strong');
  const defaultZoneLabel = zoneLabel.textContent;
  const previewWrap = zone.parentElement.querySelector('.video-preview-wrap:not(.existing-video-wrap)');
  const previewVideo = previewWrap?.querySelector('.video-preview');
  const previewMeta = previewWrap?.querySelector('.video-preview-meta');
  const removeBtn = previewWrap?.querySelector('.video-preview-remove');
  let videoObjectUrl = '';

  if (postForm) postForm.noValidate = true;

  const clearVideo = () => {
    if (videoObjectUrl) {
      URL.revokeObjectURL(videoObjectUrl);
      videoObjectUrl = '';
    }
    if (previewVideo) {
      previewVideo.pause();
      previewVideo.removeAttribute('src');
      previewVideo.load();
    }
    if (previewWrap) previewWrap.hidden = true;
    if (previewMeta) previewMeta.textContent = '';
    videoInput.value = '';
    zone.classList.remove('upload-zone-selected');
    zoneLabel.textContent = defaultZoneLabel;
  };

  videoInput.clearSelection = clearVideo;

  const handleVideoFile = (file) => {
    if (!file) return;
    const validType =
      ALLOWED_VIDEO_TYPES.has(file.type) || (!file.type && ALLOWED_VIDEO_EXT.test(file.name));
    if (!validType) {
      clearVideo();
      setUploadFeedback('Please choose an MP4 or WebM video.');
      return;
    }
    if (file.size > MAX_VIDEO_SIZE) {
      clearVideo();
      setUploadFeedback('Videos must be 50 MB or smaller.');
      return;
    }

    const transfer = new DataTransfer();
    transfer.items.add(file);
    videoInput.files = transfer.files;

    if (videoObjectUrl) URL.revokeObjectURL(videoObjectUrl);
    videoObjectUrl = URL.createObjectURL(file);
    setUploadFeedback('');
    zone.classList.add('upload-zone-selected');
    zoneLabel.textContent = file.name;

    if (previewVideo && previewWrap) {
      previewVideo.src = videoObjectUrl;
      previewWrap.hidden = false;
      previewVideo.onloadedmetadata = () => {
        if (previewVideo.duration > MAX_VIDEO_DURATION) {
          clearVideo();
          setUploadFeedback(`Videos must be ${MAX_VIDEO_DURATION} seconds or shorter.`);
          return;
        }
        if (previewMeta) {
          previewMeta.textContent = `${file.name} · ${formatDuration(previewVideo.duration)} / 1:30 max`;
        }
      };
    }
  };

  removeBtn?.addEventListener('click', () => {
    clearVideo();
    setUploadFeedback('');
  });

  videoInput.addEventListener('change', () => handleVideoFile(videoInput.files[0]));
  ['dragenter', 'dragover'].forEach((eventName) => zone.addEventListener(eventName, (event) => {
    event.preventDefault();
    zone.classList.add('dragging');
  }));
  ['dragleave', 'drop'].forEach((eventName) => zone.addEventListener(eventName, (event) => {
    event.preventDefault();
    zone.classList.remove('dragging');
  }));
  zone.addEventListener('drop', (event) => handleVideoFile(event.dataTransfer.files[0]));
}

const modeTabs = Array.from(document.querySelectorAll('[data-media-tab]'));
const modePanels = Array.from(document.querySelectorAll('[data-media-panel]'));
if (modeTabs.length && modePanels.length) {
  const setMode = (mode) => {
    activeMediaMode = mode;
    setUploadFeedback('');
    modeTabs.forEach((tab) => {
      const selected = tab.dataset.mediaTab === mode;
      tab.classList.toggle('is-active', selected);
      tab.setAttribute('aria-selected', String(selected));
    });
    modePanels.forEach((panel) => {
      panel.hidden = panel.dataset.mediaPanel !== mode;
    });
    if (mode === 'image') videoInput?.clearSelection?.();
    if (mode === 'video') imageInput?.clearSelection?.();
  };

  modeTabs.forEach((tab) => {
    tab.addEventListener('click', () => setMode(tab.dataset.mediaTab));
  });
}

if (postForm) {
  const existingPhotoGrid = document.querySelector('.existing-preview-grid');
  const existingVideoWrap = document.querySelector('.existing-video-wrap');
  const submitBtn = postForm.querySelector('button[type="submit"]');
  const originalSubmitHtml = submitBtn ? submitBtn.innerHTML : '';

  const resetSubmissionLock = () => {
    delete postForm.dataset.submitting;
    if (submitBtn) {
      submitBtn.disabled = false;
      submitBtn.removeAttribute('aria-busy');
      submitBtn.innerHTML = originalSubmitHtml;
    }
  };

  window.addEventListener('pageshow', (event) => {
    if (event.persisted) resetSubmissionLock();
  });

  postForm.addEventListener('submit', (event) => {
    if (postForm.dataset.submitting === 'true') {
      event.preventDefault();
      return;
    }

    if (!existingVideoWrap) {
      if (activeMediaMode === 'video') {
        if (!videoInput?.files?.length) {
          event.preventDefault();
          setUploadFeedback('Choose an MP4 or WebM video to share.');
          return;
        }
      } else {
        const keptCount = existingPhotoGrid
          ? existingPhotoGrid.querySelectorAll('.existing-preview-item').length
          : 0;
        if (keptCount + selectedFiles.length === 0) {
          event.preventDefault();
          setUploadFeedback(existingPhotoGrid ? 'A post needs at least one photo.' : 'Choose at least one photo to share.');
          return;
        }
      }
    }

    postForm.dataset.submitting = 'true';
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.setAttribute('aria-busy', 'true');
      submitBtn.textContent = existingPhotoGrid || existingVideoWrap ? 'Saving…' : 'Sharing…';
    }
  });
}

document.querySelectorAll('[data-carousel]').forEach((carousel) => {
  const viewport = carousel.querySelector('.carousel-viewport');
  const track = carousel.querySelector('.carousel-track');
  const slides = carousel.querySelectorAll('.carousel-slide');
  const prevBtn = carousel.querySelector('.carousel-prev');
  const nextBtn = carousel.querySelector('.carousel-next');
  const countBadge = carousel.querySelector('.carousel-count');
  const dots = Array.from(carousel.querySelectorAll('.carousel-dot'));
  if (!viewport || !track || slides.length < 2) return;

  let currentIndex = 0;
  let startX = 0;
  let startY = 0;
  let trackingTouch = false;
  let suppressClick = false;

  const goTo = (index) => {
    currentIndex = Math.max(0, Math.min(index, slides.length - 1));
    track.style.transform = `translate3d(-${currentIndex * 100}%, 0, 0)`;
    if (prevBtn) prevBtn.disabled = currentIndex === 0;
    if (nextBtn) nextBtn.disabled = currentIndex === slides.length - 1;
    if (countBadge) countBadge.textContent = `${currentIndex + 1} of ${slides.length}`;
    dots.forEach((dot, i) => {
      const active = i === currentIndex;
      dot.classList.toggle('is-active', active);
      dot.setAttribute('aria-selected', String(active));
    });
    const downloadLink = carousel.closest('[data-post-card]')?.querySelector('[data-carousel-download]');
    if (downloadLink) {
      downloadLink.href = `/posts/${downloadLink.dataset.postId}/download?index=${currentIndex}`;
    }
  };

  prevBtn?.addEventListener('click', () => goTo(currentIndex - 1));
  nextBtn?.addEventListener('click', () => goTo(currentIndex + 1));
  dots.forEach((dot, i) => dot.addEventListener('click', () => goTo(i)));

  carousel.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowLeft') {
      event.preventDefault();
      goTo(currentIndex - 1);
    } else if (event.key === 'ArrowRight') {
      event.preventDefault();
      goTo(currentIndex + 1);
    }
  });

  viewport.addEventListener('touchstart', (event) => {
    if (event.touches.length !== 1) return;
    startX = event.touches[0].clientX;
    startY = event.touches[0].clientY;
    trackingTouch = true;
  }, { passive: true });

  viewport.addEventListener('touchend', (event) => {
    if (!trackingTouch || !event.changedTouches.length) return;
    trackingTouch = false;
    const dx = event.changedTouches[0].clientX - startX;
    const dy = event.changedTouches[0].clientY - startY;
    if (Math.abs(dx) >= 36 && Math.abs(dx) > Math.abs(dy)) {
      suppressClick = true;
      window.setTimeout(() => { suppressClick = false; }, 350);
      goTo(dx < 0 ? currentIndex + 1 : currentIndex - 1);
    }
  }, { passive: true });

  viewport.addEventListener('touchcancel', () => {
    trackingTouch = false;
  }, { passive: true });

  viewport.addEventListener('click', (event) => {
    if (suppressClick) {
      event.preventDefault();
      suppressClick = false;
    }
  }, true);
});

const profileMenu = document.querySelector('[data-profile-menu]');
if (profileMenu) {
  const trigger = profileMenu.querySelector('.profile-settings-icon');
  const dropdown = profileMenu.querySelector('.profile-settings-dropdown');
  const items = () => Array.from(dropdown?.querySelectorAll('[role="menuitem"]') || []);

  const setMenuOpen = (open, focusFirst = false) => {
    if (!trigger || !dropdown) return;
    dropdown.hidden = !open;
    trigger.setAttribute('aria-expanded', String(open));
    if (open && focusFirst) items()[0]?.focus();
  };

  trigger?.addEventListener('click', () => {
    setMenuOpen(dropdown.hidden);
  });

  dropdown?.addEventListener('keydown', (event) => {
    const menuItems = items();
    const currentIdx = menuItems.indexOf(document.activeElement);
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      menuItems[(currentIdx + 1) % menuItems.length]?.focus();
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      menuItems[(currentIdx - 1 + menuItems.length) % menuItems.length]?.focus();
    }
  });

  document.addEventListener('click', (event) => {
    if (!dropdown.hidden && !profileMenu.contains(event.target)) {
      setMenuOpen(false);
    }
  });

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !dropdown.hidden) {
      setMenuOpen(false);
      trigger?.focus();
    }
  });
}

const viewer = document.querySelector('#post-viewer');
const postsDataScript = document.querySelector('#profile-posts-data');
let removeProfilePostById = null;
if (viewer && postsDataScript) {
  const posts = JSON.parse(postsDataScript.textContent || '[]');
  const track = viewer.querySelector('.viewer-track');
  const viewport = viewer.querySelector('.viewer-viewport');
  const carouselWrap = viewer.querySelector('[data-viewer-carousel]');
  const videoWrap = viewer.querySelector('.viewer-video-wrap');
  const videoEl = viewer.querySelector('.viewer-video');
  const photoCount = viewer.querySelector('.viewer-photo-count');
  const photoPrev = viewer.querySelector('.viewer-photo-prev');
  const photoNext = viewer.querySelector('.viewer-photo-next');
  const dotsWrap = viewer.querySelector('.viewer-dots');
  const captionEl = viewer.querySelector('.viewer-caption');
  const dateEl = viewer.querySelector('.viewer-date');
  const photoMetaEl = viewer.querySelector('.viewer-photo-meta');
  const viewerOptionsMenu = viewer.querySelector('.viewer-options-menu');
  const editLink = viewer.querySelector('.viewer-edit-link');
  const viewerDeleteBtn = viewer.querySelector('.viewer-delete-btn');
  const postPosEl = viewer.querySelector('.viewer-post-position');
  const closeBtn = viewer.querySelector('.viewer-close-btn');
  const prevPostBtns = viewer.querySelectorAll('.viewer-post-prev, .viewer-post-prev-mobile');
  const nextPostBtns = viewer.querySelectorAll('.viewer-post-next, .viewer-post-next-mobile');
  const viewerCommentsList = viewer.querySelector('.viewer-comment-list');
  const viewerNoComments = viewer.querySelector('.viewer-no-comments');
  const viewerLikeBtn = viewer.querySelector('.viewer-like-btn');
  const viewerLikeCount = viewer.querySelector('.viewer-like-count');
  const viewerLikesSummaryBtn = viewer.querySelector('.viewer-likes-summary');
  const viewerLikesSummaryText = viewer.querySelector('.viewer-likes-summary-text');
  const viewerCommentCount = viewer.querySelector('.viewer-comment-count');
  const viewerDownloadBtn = viewer.querySelector('.viewer-download-btn');
  const viewerCommentForm = viewer.querySelector('.viewer-comment-form');
  const viewerCommentInput = viewerCommentForm?.querySelector('input[name="text"]');
  const viewerCommentError = viewer.querySelector('.viewer-comment-error');

  let activePostIndex = 0;
  let activePhotoIndex = 0;
  let lastTrigger = null;
  let touchStartX = 0;
  let touchStartY = 0;
  let trackingTouch = false;

  const stopViewerVideo = () => {
    if (!videoEl) return;
    videoEl.pause();
    videoEl.removeAttribute('src');
    videoEl.load();
  };

  const updateCarousel = (photoIndex) => {
    const photos = posts[activePostIndex]?.photos || [];
    activePhotoIndex = Math.max(0, Math.min(photoIndex, photos.length - 1));
    track.style.transform = `translate3d(-${activePhotoIndex * 100}%, 0, 0)`;

    const hasMultiple = photos.length > 1;
    photoCount.hidden = !hasMultiple;
    photoPrev.hidden = !hasMultiple;
    photoNext.hidden = !hasMultiple;
    dotsWrap.hidden = !hasMultiple;

    if (hasMultiple) {
      photoCount.textContent = `${activePhotoIndex + 1} of ${photos.length}`;
      photoPrev.disabled = activePhotoIndex === 0;
      photoNext.disabled = activePhotoIndex === photos.length - 1;
      dotsWrap.querySelectorAll('.carousel-dot').forEach((dot, i) => {
        const active = i === activePhotoIndex;
        dot.classList.toggle('is-active', active);
        dot.setAttribute('aria-selected', String(active));
      });
    }
    const post = posts[activePostIndex];
    if (viewerDownloadBtn && post && post.mediaType !== 'video') {
      viewerDownloadBtn.href = `/posts/${post.id}/download?index=${activePhotoIndex}`;
    }
  };

  const renderViewerComments = (post) => {
    if (!viewerCommentsList) return;
    viewerCommentsList.replaceChildren();
    const comments = post.comments || [];
    if (viewerNoComments) viewerNoComments.hidden = comments.length > 0;
    if (viewerCommentCount) viewerCommentCount.textContent = String(comments.length);

    comments.forEach((comment) => {
      const li = document.createElement('li');
      li.className = 'comment-item';
      li.dataset.commentId = comment.id;

      const content = document.createElement('div');
      content.className = 'comment-content';

      const authorLink = document.createElement('a');
      authorLink.className = 'comment-author';
      authorLink.href = `/users/${comment.author.username}`;
      authorLink.textContent = `@${comment.author.username}`;

      const textSpan = document.createElement('span');
      textSpan.className = 'comment-text';
      textSpan.textContent = comment.text;

      const dateTime = document.createElement('time');
      dateTime.className = 'comment-date';
      dateTime.textContent = comment.date;

      content.append(authorLink, textSpan, dateTime);
      li.appendChild(content);

      if (comment.canDelete) {
        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'comment-delete-btn';
        delBtn.textContent = 'Delete';
        delBtn.setAttribute('aria-label', 'Delete comment');
        delBtn.addEventListener('click', async () => {
          delBtn.disabled = true;
          try {
            const response = await fetch(`/posts/${post.id}/comments/${comment.id}`, {
              method: 'DELETE',
              headers: csrfFetchHeaders({ Accept: 'application/json', 'X-Requested-With': 'fetch' }),
            });
            const data = await response.json();
            if (!response.ok) throw new Error(data.error || 'Could not delete comment.');
            post.comments = post.comments.filter((c) => c.id !== comment.id);
            renderViewerComments(post);
          } catch (error) {
            if (viewerCommentError) {
              viewerCommentError.textContent = error.message;
              viewerCommentError.hidden = false;
            }
          } finally {
            delBtn.disabled = false;
          }
        });
        li.appendChild(delBtn);
      }

      viewerCommentsList.appendChild(li);
    });
  };

  const syncViewerLikes = (post) => {
    if (!viewerLikeBtn || !viewerLikeCount) return;
    viewerLikeBtn.classList.toggle('is-liked', Boolean(post.liked));
    viewerLikeBtn.setAttribute('aria-pressed', String(Boolean(post.liked)));
    viewerLikeBtn.setAttribute('aria-label', post.liked ? 'Unlike post' : 'Like post');
    const heart = viewerLikeBtn.querySelector('svg');
    if (heart) heart.setAttribute('fill', post.liked ? 'currentColor' : 'none');
    viewerLikeCount.textContent = String(post.likesCount || 0);
    if (viewerLikesSummaryBtn && viewerLikesSummaryText) {
      const count = post.likesCount || 0;
      viewerLikesSummaryBtn.hidden = count === 0;
      viewerLikesSummaryBtn.dataset.postId = post.id;
      viewerLikesSummaryBtn.dataset.likedUsers = JSON.stringify(post.likedUsers || []);
      viewerLikesSummaryText.textContent = formatLikesSummary(post.likedUsers || [], count);
    }
  };

  const renderPost = (postIndex) => {
    if (!posts.length) return;
    activePostIndex = Math.max(0, Math.min(postIndex, posts.length - 1));
    const post = posts[activePostIndex];

    track.replaceChildren();
    dotsWrap.replaceChildren();
    stopViewerVideo();

    if (post.mediaType === 'video' && post.video) {
      if (carouselWrap) carouselWrap.hidden = true;
      if (videoWrap && videoEl) {
        videoWrap.hidden = false;
        videoEl.src = post.video;
        videoEl.setAttribute('aria-label', post.caption || `Video by ${post.author.name}`);
      }
      if (viewerDownloadBtn) viewerDownloadBtn.href = `/posts/${post.id}/download`;
      photoMetaEl.textContent = 'Short video';
    } else {
      if (videoWrap) videoWrap.hidden = true;
      if (carouselWrap) carouselWrap.hidden = false;
      post.photos.forEach((photo, index) => {
        const slide = document.createElement('div');
        slide.className = 'viewer-slide';

        const img = document.createElement('img');
        img.className = 'viewer-image';
        img.src = photo;
        img.alt = post.caption
          ? `${post.caption} (${index + 1} of ${post.photos.length})`
          : `Photo ${index + 1} of ${post.photos.length} by ${post.author.name}`;
        slide.appendChild(img);
        track.appendChild(slide);

        if (post.photos.length > 1) {
          const dot = document.createElement('button');
          dot.type = 'button';
          dot.className = `carousel-dot ${index === 0 ? 'is-active' : ''}`;
          dot.setAttribute('role', 'tab');
          dot.setAttribute('aria-selected', String(index === 0));
          dot.setAttribute('aria-label', `Photo ${index + 1} of ${post.photos.length}`);
          dot.addEventListener('click', () => updateCarousel(index));
          dotsWrap.appendChild(dot);
        }
      });
      photoMetaEl.textContent = post.photos.length === 1 ? '1 photo' : `${post.photos.length} photos`;
      updateCarousel(0);
    }

    captionEl.textContent = post.caption || 'No caption added.';
    captionEl.classList.toggle('is-empty', !post.caption);
    dateEl.textContent = post.date;

    if (viewerOptionsMenu) {
      viewerOptionsMenu.hidden = !post.editUrl;
      const menuBtn = viewerOptionsMenu.querySelector('.post-options-btn');
      const menuDrop = viewerOptionsMenu.querySelector('.post-options-dropdown');
      if (menuBtn) menuBtn.setAttribute('aria-expanded', 'false');
      if (menuDrop) menuDrop.hidden = true;
    }
    if (editLink) {
      editLink.hidden = !post.editUrl;
      if (post.editUrl) {
        editLink.href = post.editUrl;
        editLink.textContent = post.mediaType === 'video' ? 'Edit reel' : 'Edit post';
      }
    }
    if (viewerDeleteBtn) {
      viewerDeleteBtn.dataset.postId = post.id;
      viewerDeleteBtn.dataset.mediaType = post.mediaType || 'image';
      viewerDeleteBtn.textContent = post.mediaType === 'video' ? 'Delete reel' : 'Delete post';
    }

    if (viewerCommentError) {
      viewerCommentError.textContent = '';
      viewerCommentError.hidden = true;
    }
    if (viewerCommentForm) {
      viewerCommentForm.action = `/posts/${post.id}/comments`;
      if (viewerCommentInput) viewerCommentInput.value = '';
    }
    syncViewerLikes(post);
    renderViewerComments(post);

    postPosEl.textContent = `Post ${activePostIndex + 1} of ${posts.length}`;
    prevPostBtns.forEach((btn) => { btn.disabled = activePostIndex === 0; });
    nextPostBtns.forEach((btn) => { btn.disabled = activePostIndex === posts.length - 1; });
  };

  const openViewer = (postIndex, triggerEl = null) => {
    lastTrigger = triggerEl;
    renderPost(postIndex);
    viewer.hidden = false;
    document.body.classList.add('viewer-open');
    closeBtn?.focus();
  };

  const closeViewer = () => {
    if (viewer.hidden) return;
    stopViewerVideo();
    viewer.hidden = true;
    document.body.classList.remove('viewer-open');
    lastTrigger?.focus();
    lastTrigger = null;
  };

  removeProfilePostById = (deletedId) => {
    const idx = posts.findIndex((p) => p.id === deletedId);
    if (idx !== -1) posts.splice(idx, 1);

    const gridWrap = document.querySelector(`.grid-photo-wrap[data-grid-post-id="${deletedId}"]`);
    gridWrap?.remove();

    document.querySelectorAll('.photo-grid .grid-photo[data-post-index]').forEach((btn, nextIdx) => {
      btn.dataset.postIndex = String(nextIdx);
    });

    const statsFirst = document.querySelector('.profile-stats span:first-child');
    if (statsFirst) {
      const strong = document.createElement('strong');
      strong.textContent = String(posts.length);
      statsFirst.replaceChildren(strong, document.createTextNode(` ${posts.length === 1 ? 'post' : 'posts'}`));
    }
    const tabCount = document.querySelector('.profile-grid-tab small');
    if (tabCount) tabCount.textContent = String(posts.length);

    if (!viewer.hidden) {
      stopViewerVideo();
      viewer.hidden = true;
      document.body.classList.remove('viewer-open');
      lastTrigger = null;
    }

    if (!posts.length) {
      const gridEl = document.querySelector('.photo-grid');
      if (gridEl) {
        const empty = document.createElement('div');
        empty.className = 'empty-card profile-empty';
        empty.innerHTML = '<div class="empty-art">✳</div><h2>Your first photo is waiting.</h2><p>Share a moment and it will live here.</p><a class="button button-dark" href="/posts/new">Create your first post</a>';
        gridEl.replaceWith(empty);
      }
    }
  };

  document.querySelectorAll('.grid-photo[data-post-index]').forEach((btn) => {
    btn.addEventListener('click', () => {
      openViewer(Number(btn.dataset.postIndex), btn);
    });
  });

  viewer.querySelectorAll('[data-viewer-close]').forEach((el) => {
    el.addEventListener('click', closeViewer);
  });

  photoPrev?.addEventListener('click', () => updateCarousel(activePhotoIndex - 1));
  photoNext?.addEventListener('click', () => updateCarousel(activePhotoIndex + 1));
  prevPostBtns.forEach((btn) => btn.addEventListener('click', () => renderPost(activePostIndex - 1)));
  nextPostBtns.forEach((btn) => btn.addEventListener('click', () => renderPost(activePostIndex + 1)));

  viewerLikeBtn?.addEventListener('click', async () => {
    const post = posts[activePostIndex];
    if (!post) return;
    viewerLikeBtn.disabled = true;
    try {
      const response = await fetch(`/posts/${post.id}/like`, {
        method: 'POST',
        headers: csrfFetchHeaders({ Accept: 'application/json', 'X-Requested-With': 'fetch' }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Could not update like.');
      post.liked = data.liked;
      post.likesCount = data.likesCount;
      post.likedUsers = data.likedUsers || post.likedUsers || [];
      syncViewerLikes(post);
    } catch (error) {
      if (viewerCommentError) {
        viewerCommentError.textContent = error.message;
        viewerCommentError.hidden = false;
      }
    } finally {
      viewerLikeBtn.disabled = false;
    }
  });

  viewerCommentForm?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const post = posts[activePostIndex];
    if (!post || !viewerCommentInput) return;
    const text = viewerCommentInput.value.trim();
    if (!text) return;
    const submitBtn = viewerCommentForm.querySelector('button[type="submit"]');
    if (submitBtn) submitBtn.disabled = true;
    if (viewerCommentError) viewerCommentError.hidden = true;

    try {
      const response = await fetch(`/posts/${post.id}/comments`, {
        method: 'POST',
        headers: csrfFetchHeaders({
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'X-Requested-With': 'fetch',
        }),
        body: JSON.stringify({ text }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Could not post comment.');
      post.comments.push(data.comment);
      viewerCommentInput.value = '';
      renderViewerComments(post);
    } catch (error) {
      if (viewerCommentError) {
        viewerCommentError.textContent = error.message;
        viewerCommentError.hidden = false;
      }
    } finally {
      if (submitBtn) submitBtn.disabled = false;
    }
  });

  viewport?.addEventListener('touchstart', (event) => {
    if (event.touches.length !== 1) return;
    touchStartX = event.touches[0].clientX;
    touchStartY = event.touches[0].clientY;
    trackingTouch = true;
  }, { passive: true });

  viewport?.addEventListener('touchend', (event) => {
    if (!trackingTouch || !event.changedTouches.length) return;
    trackingTouch = false;
    const dx = event.changedTouches[0].clientX - touchStartX;
    const dy = event.changedTouches[0].clientY - touchStartY;
    if (Math.abs(dx) >= 36 && Math.abs(dx) > Math.abs(dy)) {
      const photos = posts[activePostIndex]?.photos || [];
      if (photos.length > 1) {
        updateCarousel(dx < 0 ? activePhotoIndex + 1 : activePhotoIndex - 1);
      }
    }
  }, { passive: true });

  viewport?.addEventListener('touchcancel', () => {
    trackingTouch = false;
  }, { passive: true });

  document.addEventListener('keydown', (event) => {
    if (viewer.hidden) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      closeViewer();
    } else if (event.key === 'ArrowLeft') {
      const post = posts[activePostIndex];
      const photos = post?.photos || [];
      if (post?.mediaType !== 'video' && photos.length > 1 && activePhotoIndex > 0) {
        event.preventDefault();
        updateCarousel(activePhotoIndex - 1);
      } else if (activePostIndex > 0) {
        event.preventDefault();
        renderPost(activePostIndex - 1);
      }
    } else if (event.key === 'ArrowRight') {
      const post = posts[activePostIndex];
      const photos = post?.photos || [];
      if (post?.mediaType !== 'video' && photos.length > 1 && activePhotoIndex < photos.length - 1) {
        event.preventDefault();
        updateCarousel(activePhotoIndex + 1);
      } else if (activePostIndex < posts.length - 1) {
        event.preventDefault();
        renderPost(activePostIndex + 1);
      }
    }
  });
}

const feedVideos = Array.from(document.querySelectorAll('[data-feed-video]'));
if (feedVideos.length) {
  const reducedMotionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
  const enforceMotionPreference = () => {
    if (reducedMotionQuery.matches) {
      feedVideos.forEach((video) => { video.autoplay = false; });
    }
  };
  enforceMotionPreference();
  reducedMotionQuery.addEventListener('change', enforceMotionPreference);

  feedVideos.forEach((video) => {
    const syncMuteButton = () => {
      const wrap = video.closest('.post-video-wrap, .reel-video-wrap');
      const muteBtn = wrap?.querySelector('[data-video-mute]');
      if (!muteBtn) return;
      const isMuted = Boolean(video.muted || video.volume === 0);
      muteBtn.setAttribute('aria-pressed', String(isMuted));
      muteBtn.setAttribute('aria-label', isMuted ? 'Unmute audio' : 'Mute audio');
      muteBtn.setAttribute('title', isMuted ? 'Unmute audio' : 'Mute audio');
      const mutedIcon = muteBtn.querySelector('.mute-icon-muted');
      const soundIcon = muteBtn.querySelector('.mute-icon-sound');
      if (mutedIcon) mutedIcon.hidden = !isMuted;
      if (soundIcon) soundIcon.hidden = isMuted;
    };

    syncMuteButton();
    video.addEventListener('volumechange', syncMuteButton);
    video.addEventListener('play', () => {
      feedVideos.forEach((other) => {
        if (other !== video && !other.paused) other.pause();
      });
    });
  });

  document.addEventListener('click', (event) => {
    const muteBtn = event.target.closest('[data-video-mute]');
    if (!muteBtn) return;
    const wrap = muteBtn.closest('.post-video-wrap, .reel-video-wrap');
    const video = wrap?.querySelector('[data-feed-video]');
    if (!video) return;
    video.muted = !video.muted;
    if (!video.muted && video.volume === 0) video.volume = 1;
  });

  if ('IntersectionObserver' in window) {
    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (!entry.isIntersecting && !entry.target.paused) {
            entry.target.pause();
          }
        });
      },
      { threshold: 0.25 },
    );
    feedVideos.forEach((video) => observer.observe(video));
  }

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      feedVideos.forEach((video) => {
        if (!video.paused) video.pause();
      });
    }
  });
}

const formatLikesSummary = (likedUsers = [], fallbackCount = likedUsers.length) => {
  const count = Math.max(fallbackCount, likedUsers.length);
  if (!count) return '';
  const first = likedUsers[0]?.name?.split(' ')[0] || likedUsers[0]?.username || 'Someone';
  if (count === 1) return `Liked by ${first}`;
  const others = count - 1;
  return `Liked by ${first} and ${others} ${others === 1 ? 'other' : 'others'}`;
};

const syncUnreadBadges = (count) => {
  const numeric = Math.max(0, Number(count) || 0);
  const label = numeric > 99 ? '99+' : String(numeric);
  document.querySelectorAll('[data-unread-badge]').forEach((badge) => {
    badge.textContent = label;
    badge.hidden = numeric === 0;
  });
};

const renderUserListRows = (listEl, users, emptyText = 'No users found.') => {
  if (!listEl) return;
  listEl.replaceChildren();
  if (!users.length) {
    const empty = document.createElement('li');
    empty.className = 'likes-empty';
    empty.textContent = emptyText;
    listEl.appendChild(empty);
    return;
  }

  users.forEach((user) => {
    const li = document.createElement('li');
    const link = document.createElement('a');
    link.className = 'suggested-person likes-user-row';
    link.href = `/users/${user.username}`;

    const avatar = document.createElement('span');
    avatar.className = 'avatar avatar-small';
    if (user.avatar) {
      const img = document.createElement('img');
      img.src = user.avatar;
      img.alt = '';
      avatar.appendChild(img);
    } else {
      avatar.textContent = (user.name || user.username || '?').charAt(0).toUpperCase();
    }

    const info = document.createElement('span');
    const strong = document.createElement('strong');
    strong.textContent = user.name;
    const small = document.createElement('small');
    small.textContent = `@${user.username}`;
    info.append(strong, small);

    const arrow = document.createElement('span');
    arrow.className = 'person-arrow';
    arrow.textContent = '↗';

    link.append(avatar, info, arrow);
    li.appendChild(link);
    listEl.appendChild(li);
  });
};

const likesModal = document.querySelector('#likes-modal');
if (likesModal) {
  const likesList = likesModal.querySelector('.likes-list');
  const likesCloseBtn = likesModal.querySelector('.likes-close-btn');
  let lastLikesTrigger = null;

  const closeLikesModal = () => {
    if (likesModal.hidden) return;
    likesModal.hidden = true;
    lastLikesTrigger?.focus();
    lastLikesTrigger = null;
  };

  const openLikesModal = async (trigger) => {
    lastLikesTrigger = trigger;
    let users = [];
    try {
      users = JSON.parse(trigger.dataset.likedUsers || '[]');
    } catch {}
    renderUserListRows(likesList, users, 'No likes yet.');
    likesModal.hidden = false;
    likesCloseBtn?.focus();

    const postId = trigger.dataset.postId;
    if (postId) {
      try {
        const response = await fetch(`/posts/${postId}/likes`, {
          headers: { Accept: 'application/json', 'X-Requested-With': 'fetch' },
        });
        if (response.ok) {
          const data = await response.json();
          if (Array.isArray(data.likedUsers)) {
            trigger.dataset.likedUsers = JSON.stringify(data.likedUsers);
            renderUserListRows(likesList, data.likedUsers, 'No likes yet.');
          }
        }
      } catch {}
    }
  };

  likesModal.querySelectorAll('[data-likes-close]').forEach((el) => {
    el.addEventListener('click', closeLikesModal);
  });

  document.addEventListener('click', (event) => {
    const trigger = event.target.closest('[data-likes-trigger]');
    if (trigger) openLikesModal(trigger);
  });

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !likesModal.hidden) {
      event.preventDefault();
      closeLikesModal();
    }
  });
}

const followListModal = document.querySelector('#follow-list-modal');
if (followListModal) {
  const followList = followListModal.querySelector('.follow-users-list');
  const followTitle = followListModal.querySelector('#follow-modal-title');
  const followCloseBtn = followListModal.querySelector('.likes-close-btn');
  let lastFollowTrigger = null;

  const closeFollowModal = () => {
    if (followListModal.hidden) return;
    followListModal.hidden = true;
    lastFollowTrigger?.focus();
    lastFollowTrigger = null;
  };

  const openFollowModal = async (trigger) => {
    lastFollowTrigger = trigger;
    const { listKind = 'followers', username = '' } = trigger.dataset;
    const isFollowers = listKind === 'followers';
    const emptyText = isFollowers ? 'No followers yet.' : 'Not following anyone yet.';
    if (followTitle) followTitle.textContent = isFollowers ? 'Followers' : 'Following';

    let users = [];
    try {
      users = JSON.parse(trigger.dataset.users || '[]');
    } catch {}
    renderUserListRows(followList, users, emptyText);
    followListModal.hidden = false;
    followCloseBtn?.focus();

    if (username) {
      try {
        const response = await fetch(`/users/${encodeURIComponent(username)}/${isFollowers ? 'followers' : 'following'}`, {
          headers: { Accept: 'application/json', 'X-Requested-With': 'fetch' },
        });
        if (response.ok) {
          const data = await response.json();
          if (Array.isArray(data.users)) {
            trigger.dataset.users = JSON.stringify(data.users);
            renderUserListRows(followList, data.users, emptyText);
          }
        }
      } catch {}
    }
  };

  followListModal.querySelectorAll('[data-follow-close]').forEach((el) => {
    el.addEventListener('click', closeFollowModal);
  });

  document.addEventListener('click', (event) => {
    const trigger = event.target.closest('[data-follow-list-trigger]');
    if (trigger) openFollowModal(trigger);
  });

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !followListModal.hidden) {
      event.preventDefault();
      closeFollowModal();
    }
  });
}

document.addEventListener('submit', async (event) => {
  const followForm = event.target.closest('[data-follow-form]');
  if (!followForm) return;
  event.preventDefault();
  const btn = followForm.querySelector('button[type="submit"]');
  const username = followForm.dataset.username || '';
  const allButtons = username
    ? Array.from(document.querySelectorAll(`[data-follow-form][data-username="${username}"] button[type="submit"]`))
    : (btn ? [btn] : []);
  allButtons.forEach((b) => { b.disabled = true; });

  try {
    const response = await fetch(followForm.action, {
      method: 'POST',
      headers: csrfFetchHeaders({ Accept: 'application/json', 'X-Requested-With': 'fetch' }),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(data.error || 'Could not update follow status.');
    }

    const isFollowing = Boolean(data.following);
    allButtons.forEach((b) => {
      b.textContent = isFollowing ? 'Following' : 'Follow';
      b.classList.toggle('is-following', isFollowing);
      b.classList.toggle('is-follow', !isFollowing);
      b.setAttribute('aria-pressed', String(isFollowing));
    });

    const followersCountEl = document.querySelector('[data-followers-count]');
    const followersLabelEl = document.querySelector('[data-followers-label]');
    const followingCountEl = document.querySelector('[data-following-count]');
    const followersTrigger = document.querySelector('[data-follow-list-trigger][data-list-kind="followers"]');

    if (followersCountEl && typeof data.followersCount === 'number') {
      followersCountEl.textContent = String(data.followersCount);
    }
    if (followersLabelEl && typeof data.followersCount === 'number') {
      followersLabelEl.textContent = data.followersCount === 1 ? 'follower' : 'followers';
    }
    if (followingCountEl && typeof data.followingCount === 'number') {
      followingCountEl.textContent = String(data.followingCount);
    }
    if (followersTrigger && Array.isArray(data.followers)) {
      followersTrigger.dataset.users = JSON.stringify(data.followers);
    }
  } catch (error) {
    showStatusNotice(error.message || 'Could not update follow status.', 'error');
  } finally {
    allButtons.forEach((b) => { b.disabled = false; });
  }
});

const buildCommentItemElement = (postId, comment) => {
  const li = document.createElement('li');
  li.className = 'comment-item';
  li.dataset.commentId = comment.id;

  const content = document.createElement('div');
  content.className = 'comment-content';

  const authorLink = document.createElement('a');
  authorLink.className = 'comment-author';
  authorLink.href = `/users/${comment.author.username}`;
  authorLink.textContent = `@${comment.author.username}`;

  const textSpan = document.createElement('span');
  textSpan.className = 'comment-text';
  textSpan.textContent = comment.text;

  const dateTime = document.createElement('time');
  dateTime.className = 'comment-date';
  dateTime.textContent = comment.date;

  content.append(authorLink, textSpan, dateTime);
  li.appendChild(content);

  if (comment.canDelete) {
    const form = document.createElement('form');
    form.className = 'action-inline-form';
    form.action = `/posts/${postId}/comments/${comment.id}?_method=DELETE`;
    form.method = 'post';
    form.dataset.commentDelete = '';
    form.dataset.postId = postId;
    form.dataset.commentId = comment.id;

    const delBtn = document.createElement('button');
    delBtn.type = 'submit';
    delBtn.className = 'comment-delete-btn';
    delBtn.setAttribute('aria-label', 'Delete comment');
    delBtn.textContent = 'Delete';
    form.appendChild(delBtn);
    li.appendChild(form);
  }

  return li;
};

const updatePostCommentSummary = (postId, count) => {
  document.querySelectorAll(`[data-comment-count="${postId}"]`).forEach((el) => {
    el.textContent = String(count);
  });
  const peekBtn = document.querySelector(`[data-comment-peek][data-post-id="${postId}"]`);
  if (peekBtn) {
    peekBtn.hidden = count === 0;
    if (count > 0) {
      peekBtn.textContent = count === 1 ? 'View 1 comment' : `View all ${count} comments`;
    }
  }
};

document.addEventListener('submit', async (event) => {
  const likeForm = event.target.closest('[data-like-form]');
  if (likeForm) {
    event.preventDefault();
    const btn = likeForm.querySelector('.like-btn');
    const countEl = likeForm.querySelector('[data-like-count]');
    if (btn) btn.disabled = true;
    try {
      const response = await fetch(likeForm.action, {
        method: 'POST',
        headers: csrfFetchHeaders({ Accept: 'application/json', 'X-Requested-With': 'fetch' }),
      });
      const data = await response.json();
      if (!response.ok) return;
      if (btn) {
        btn.classList.toggle('is-liked', Boolean(data.liked));
        btn.setAttribute('aria-pressed', String(Boolean(data.liked)));
        btn.setAttribute('aria-label', data.liked ? 'Unlike post' : 'Like post');
        const svg = btn.querySelector('svg');
        if (svg) svg.setAttribute('fill', data.liked ? 'currentColor' : 'none');
      }
      if (countEl) countEl.textContent = String(data.likesCount);
      const postId = likeForm.dataset.postId;
      const summaryTrigger = document.querySelector(`[data-likes-trigger][data-post-id="${postId}"]`);
      const summarySpan = document.querySelector(`[data-likes-summary="${postId}"]`);
      if (summaryTrigger && summarySpan) {
        const likedUsers = data.likedUsers || [];
        summaryTrigger.dataset.likedUsers = JSON.stringify(likedUsers);
        summaryTrigger.hidden = data.likesCount === 0;
        summarySpan.textContent = formatLikesSummary(likedUsers, data.likesCount);
      }
    } finally {
      if (btn) btn.disabled = false;
    }
    return;
  }

  const readSingleForm = event.target.closest('[data-notification-read]');
  if (readSingleForm) {
    event.preventDefault();
    const { notificationId } = readSingleForm.dataset;
    const btn = readSingleForm.querySelector('button');
    if (btn) btn.disabled = true;
    try {
      const response = await fetch(`/notifications/${notificationId}/read`, {
        method: 'POST',
        headers: csrfFetchHeaders({ Accept: 'application/json', 'X-Requested-With': 'fetch' }),
      });
      const data = await response.json();
      if (!response.ok) return;
      readSingleForm.closest('[data-notification-item]')?.classList.remove('is-unread');
      readSingleForm.remove();
      syncUnreadBadges(data.unreadCount);
      if (data.unreadCount === 0) {
        const allBtn = document.querySelector('[data-notifications-read-all] button');
        if (allBtn) allBtn.disabled = true;
      }
    } finally {
      if (btn) btn.disabled = false;
    }
    return;
  }

  const readAllForm = event.target.closest('[data-notifications-read-all]');
  if (readAllForm) {
    event.preventDefault();
    const btn = readAllForm.querySelector('button');
    if (btn) btn.disabled = true;
    try {
      const response = await fetch('/notifications/read-all', {
        method: 'POST',
        headers: csrfFetchHeaders({ Accept: 'application/json', 'X-Requested-With': 'fetch' }),
      });
      const data = await response.json();
      if (!response.ok) return;
      document.querySelectorAll('[data-notification-item].is-unread').forEach((item) => {
        item.classList.remove('is-unread');
        item.querySelector('[data-notification-read]')?.remove();
      });
      syncUnreadBadges(data.unreadCount);
    } catch {
      if (btn) btn.disabled = false;
    }
    return;
  }

  const commentForm = event.target.closest('[data-comment-form]');
  if (commentForm) {
    event.preventDefault();
    const postId = commentForm.dataset.postId;
    const input = commentForm.querySelector('input[name="text"]');
    const submitBtn = commentForm.querySelector('button[type="submit"]');
    const panel = commentForm.closest('.comments-panel');
    const errorEl = panel?.querySelector('.comment-error');
    const listEl = panel?.querySelector(`[data-comment-list="${postId}"]`);
    const text = input?.value.trim() || '';
    if (!text) return;

    if (submitBtn) submitBtn.disabled = true;
    if (errorEl) errorEl.hidden = true;

    try {
      const response = await fetch(commentForm.action, {
        method: 'POST',
        headers: csrfFetchHeaders({
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'X-Requested-With': 'fetch',
        }),
        body: JSON.stringify({ text }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Could not post comment.');
      listEl?.appendChild(buildCommentItemElement(postId, data.comment));
      if (input) input.value = '';
      updatePostCommentSummary(postId, data.commentsCount);
    } catch (error) {
      if (errorEl) {
        errorEl.textContent = error.message;
        errorEl.hidden = false;
      }
    } finally {
      if (submitBtn) submitBtn.disabled = false;
    }
    return;
  }

  const deleteForm = event.target.closest('[data-comment-delete]');
  if (deleteForm) {
    event.preventDefault();
    const { postId, commentId } = deleteForm.dataset;
    const btn = deleteForm.querySelector('button[type="submit"]');
    if (btn) btn.disabled = true;
    try {
      const response = await fetch(`/posts/${postId}/comments/${commentId}`, {
        method: 'DELETE',
        headers: csrfFetchHeaders({ Accept: 'application/json', 'X-Requested-With': 'fetch' }),
      });
      const data = await response.json();
      if (!response.ok) return;
      deleteForm.closest('.comment-item')?.remove();
      updatePostCommentSummary(postId, data.commentsCount);
    } finally {
      if (btn) btn.disabled = false;
    }
  }
});

document.addEventListener('click', (event) => {
  const toggleBtn = event.target.closest('[data-comment-toggle], [data-comment-peek]');
  if (!toggleBtn) return;
  const postId = toggleBtn.dataset.postId;
  const panel = document.getElementById(`comments-${postId}`);
  if (!panel) return;
  const isPeek = toggleBtn.hasAttribute('data-comment-peek');
  const nextOpen = isPeek ? true : panel.hidden;
  panel.hidden = !nextOpen;
  const mainToggle = document.querySelector(`[data-comment-toggle][data-post-id="${postId}"]`);
  if (mainToggle) mainToggle.setAttribute('aria-expanded', String(nextOpen));
  if (nextOpen) {
    panel.querySelector('input[name="text"]')?.focus();
  }
});

const closeAllPostMenus = (exceptMenu = null) => {
  document.querySelectorAll('[data-post-menu]').forEach((menu) => {
    if (menu === exceptMenu) return;
    const btn = menu.querySelector('.post-options-btn');
    const dropdown = menu.querySelector('.post-options-dropdown');
    if (dropdown) dropdown.hidden = true;
    if (btn) btn.setAttribute('aria-expanded', 'false');
  });
};

document.addEventListener('click', (event) => {
  const menuBtn = event.target.closest('[data-post-menu] .post-options-btn');
  if (menuBtn) {
    const menu = menuBtn.closest('[data-post-menu]');
    const dropdown = menu?.querySelector('.post-options-dropdown');
    if (!dropdown) return;
    const willOpen = dropdown.hidden;
    closeAllPostMenus(willOpen ? menu : null);
    dropdown.hidden = !willOpen;
    menuBtn.setAttribute('aria-expanded', String(willOpen));
    return;
  }

  if (!event.target.closest('[data-post-menu]')) {
    closeAllPostMenus();
  }
});

document.addEventListener('keydown', (event) => {
  const openDropdown = document.querySelector('[data-post-menu] .post-options-dropdown:not([hidden])');
  if (!openDropdown) return;
  const menu = openDropdown.closest('[data-post-menu]');
  const btn = menu?.querySelector('.post-options-btn');

  if (event.key === 'Escape') {
    event.preventDefault();
    event.stopPropagation();
    closeAllPostMenus();
    btn?.focus();
    return;
  }

  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    const items = Array.from(openDropdown.querySelectorAll('[role="menuitem"]'));
    if (!items.length) return;
    event.preventDefault();
    const idx = items.indexOf(document.activeElement);
    const delta = event.key === 'ArrowDown' ? 1 : -1;
    const next = idx === -1 ? (delta > 0 ? 0 : items.length - 1) : (idx + delta + items.length) % items.length;
    items[next]?.focus();
  }
});

const deleteModal = document.querySelector('#delete-confirm-modal');
if (deleteModal) {
  const titleEl = deleteModal.querySelector('#delete-modal-title');
  const copyEl = deleteModal.querySelector('.delete-dialog-copy');
  const errorEl = deleteModal.querySelector('.delete-modal-error');
  const confirmBtn = deleteModal.querySelector('[data-delete-confirm]');
  const cancelBtns = deleteModal.querySelectorAll('[data-delete-close]');
  let pendingDelete = null;

  const closeDeleteModal = (restoreFocus = true) => {
    if (deleteModal.hidden) return;
    deleteModal.hidden = true;
    const trigger = pendingDelete?.triggerEl;
    pendingDelete = null;
    if (errorEl) {
      errorEl.textContent = '';
      errorEl.hidden = true;
    }
    if (confirmBtn) {
      confirmBtn.disabled = false;
      confirmBtn.textContent = 'Delete';
    }
    if (restoreFocus && trigger?.isConnected) trigger.focus();
  };

  document.addEventListener('click', (event) => {
    const trigger = event.target.closest('[data-post-delete-trigger]');
    if (!trigger) return;
    closeAllPostMenus();
    const { postId, mediaType = 'image', redirectAfterDelete = '' } = trigger.dataset;
    if (!postId) return;

    const isVideo = mediaType === 'video';
    pendingDelete = { postId, isVideo, redirectAfterDelete, triggerEl: trigger };

    if (titleEl) titleEl.textContent = isVideo ? 'Delete reel?' : 'Delete post?';
    if (copyEl) {
      copyEl.textContent = isVideo
        ? 'This will permanently remove this reel, its video file, likes, comments, and notifications. This action cannot be undone.'
        : 'This will permanently remove this post, its photo files, likes, comments, and notifications. This action cannot be undone.';
    }
    if (errorEl) {
      errorEl.textContent = '';
      errorEl.hidden = true;
    }
    deleteModal.hidden = false;
    confirmBtn?.focus();
  });

  cancelBtns.forEach((btn) => btn.addEventListener('click', () => closeDeleteModal(true)));

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !deleteModal.hidden) {
      event.preventDefault();
      event.stopPropagation();
      closeDeleteModal(true);
    }
  });

  confirmBtn?.addEventListener('click', async () => {
    if (!pendingDelete) return;
    const { postId, isVideo, redirectAfterDelete } = pendingDelete;
    confirmBtn.disabled = true;
    confirmBtn.textContent = 'Deleting…';
    if (errorEl) {
      errorEl.textContent = '';
      errorEl.hidden = true;
    }

    try {
      const response = await fetch(`/posts/${postId}`, {
        method: 'DELETE',
        headers: csrfFetchHeaders({ Accept: 'application/json', 'X-Requested-With': 'fetch' }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(data.error || 'Could not delete right now.');
      }

      const successText = data.message || (isVideo ? 'Your reel has been deleted.' : 'Your post has been deleted.');
      const onSinglePostPage = window.location.pathname === `/posts/${postId}`;

      if (redirectAfterDelete || onSinglePostPage) {
        try {
          sessionStorage.setItem('frame.flashSuccess', successText);
        } catch {}
        window.location.assign(redirectAfterDelete || (isVideo ? '/reels' : '/'));
        return;
      }

      closeDeleteModal(false);

      const card = document.querySelector(`[data-post-card="${postId}"]`);
      if (card) {
        const list = card.closest('.post-list, .reel-list');
        card.querySelectorAll('video').forEach((v) => v.pause());
        card.remove();
        if (list && !list.querySelector('.post-card')) {
          const empty = document.createElement('div');
          empty.className = 'empty-card';
          if (list.classList.contains('reel-list')) {
            empty.innerHTML = '<div class="empty-art">▶</div><h2>No reels shared yet.</h2><p>Share an MP4 or WebM clip up to 90 seconds to start the stream.</p><a class="button button-dark" href="/posts/new?type=video">Post your first reel</a>';
          } else {
            empty.innerHTML = '<div class="empty-art">✳</div><h2>Your feed starts here.</h2><p>Share the first photo, or make a friend and see what they notice.</p><a class="button button-dark" href="/posts/new">Create your first post</a>';
          }
          list.replaceWith(empty);
        }
      }

      if (typeof removeProfilePostById === 'function') {
        removeProfilePostById(postId);
      }

      showStatusNotice(successText, 'success');
    } catch (error) {
      confirmBtn.disabled = false;
      confirmBtn.textContent = 'Delete';
      if (errorEl) {
        errorEl.textContent = error.message || 'Could not delete right now.';
        errorEl.hidden = false;
      }
    }
  });
}

const syncUnreadMessagesBadges = (count) => {
  const numeric = Math.max(0, Number(count) || 0);
  const label = numeric > 99 ? '99+' : String(numeric);
  document.querySelectorAll('[data-unread-messages-badge]').forEach((badge) => {
    badge.textContent = label;
    badge.hidden = numeric === 0;
  });
};

const formatChatTime = (isoString) => {
  try {
    return new Intl.DateTimeFormat('en', { hour: 'numeric', minute: '2-digit' }).format(new Date(isoString));
  } catch {
    return '';
  }
};

const buildChatBubbleElement = (msg, currentUserId) => {
  const isOwn = typeof msg.isOwn === 'boolean' ? msg.isOwn : msg.senderId === currentUserId;
  const li = document.createElement('li');
  li.className = `chat-bubble-row ${isOwn ? 'is-own' : 'is-theirs'}`;
  li.dataset.messageId = msg.id;

  const bubble = document.createElement('div');
  bubble.className = 'chat-bubble';

  const textEl = document.createElement('p');
  textEl.className = 'chat-text';
  textEl.textContent = msg.text;

  const metaEl = document.createElement('span');
  metaEl.className = 'chat-meta';

  const timeEl = document.createElement('time');
  timeEl.dateTime = msg.createdAt;
  timeEl.textContent = formatChatTime(msg.createdAt);
  metaEl.appendChild(timeEl);

  if (isOwn) {
    const readSpan = document.createElement('span');
    readSpan.className = 'chat-read-status';
    readSpan.dataset.readStatus = '';
    readSpan.textContent = msg.readByOther ? ' · Read' : ' · Sent';
    metaEl.appendChild(readSpan);
  }

  bubble.append(textEl, metaEl);
  li.appendChild(bubble);
  return li;
};

const chatScroll = document.querySelector('[data-chat-scroll]');
const chatMessagesList = document.querySelector('[data-chat-messages]');
const chatForm = document.querySelector('[data-chat-form]');
const inboxList = document.querySelector('[data-inbox-list]');
const activeConvId = chatScroll?.dataset.conversationId || '';
const currentChatUserId = chatScroll?.dataset.currentUserId || '';

if (chatScroll) {
  chatScroll.scrollTop = chatScroll.scrollHeight;
}

const appendChatMessage = (msg) => {
  if (!chatMessagesList || !msg?.id) return;
  if (chatMessagesList.querySelector(`[data-message-id="${msg.id}"]`)) return;
  document.querySelector('[data-chat-empty]')?.remove();
  chatMessagesList.appendChild(buildChatBubbleElement(msg, currentChatUserId));
  if (chatScroll) {
    chatScroll.scrollTop = chatScroll.scrollHeight;
  }
};

const updateInboxRowPreview = ({ conversationId, preview, isMine, incrementUnread = false, clearUnread = false }) => {
  if (!inboxList || !conversationId) return;
  const item = inboxList.querySelector(`[data-inbox-item="${conversationId}"]`);
  if (!item) return;

  const previewEl = item.querySelector('[data-inbox-preview]');
  if (previewEl && typeof preview === 'string') {
    previewEl.textContent = isMine ? `You: ${preview}` : preview;
  }
  const timeEl = item.querySelector('.inbox-time');
  if (timeEl) {
    timeEl.textContent = new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric', year: 'numeric' }).format(new Date());
  }

  const unreadPill = item.querySelector('[data-inbox-unread]');
  if (unreadPill) {
    if (clearUnread) {
      item.classList.remove('is-unread');
      unreadPill.textContent = '0';
      unreadPill.hidden = true;
    } else if (incrementUnread) {
      const next = (Number(unreadPill.textContent) || 0) + 1;
      item.classList.add('is-unread');
      unreadPill.textContent = next > 99 ? '99+' : String(next);
      unreadPill.hidden = false;
    }
  }

  inboxList.prepend(item);
};

if (chatForm && activeConvId) {
  const input = chatForm.querySelector('input[name="text"]');
  const submitBtn = chatForm.querySelector('button[type="submit"]');
  const errorEl = chatForm.querySelector('.chat-error');

  chatForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    const text = input?.value.trim() || '';
    if (!text) return;
    if (errorEl) {
      errorEl.textContent = '';
      errorEl.hidden = true;
    }
    if (submitBtn) submitBtn.disabled = true;

    try {
      const response = await fetch(chatForm.action, {
        method: 'POST',
        headers: csrfFetchHeaders({
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'X-Requested-With': 'fetch',
        }),
        body: JSON.stringify({ text }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(data.error || 'Could not send message.');
      }
      appendChatMessage(data.message);
      updateInboxRowPreview({
        conversationId: activeConvId,
        preview: text.slice(0, 140),
        isMine: true,
      });
      if (input) input.value = '';
    } catch (error) {
      if (errorEl) {
        errorEl.textContent = error.message || 'Could not send message.';
        errorEl.hidden = false;
      }
    } finally {
      if (submitBtn) submitBtn.disabled = false;
      input?.focus();
    }
  });
}

const loadOlderBtn = document.querySelector('[data-load-older-messages]');
if (loadOlderBtn && activeConvId && chatMessagesList && chatScroll) {
  loadOlderBtn.addEventListener('click', async () => {
    const before = loadOlderBtn.dataset.nextBefore;
    if (!before) return;
    loadOlderBtn.disabled = true;
    loadOlderBtn.textContent = 'Loading…';

    try {
      const response = await fetch(`/messages/${activeConvId}?before=${encodeURIComponent(before)}`, {
        headers: { Accept: 'application/json', 'X-Requested-With': 'fetch' },
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) return;

      const prevHeight = chatScroll.scrollHeight;
      const fragment = document.createDocumentFragment();
      (data.messages || []).forEach((msg) => {
        if (!chatMessagesList.querySelector(`[data-message-id="${msg.id}"]`)) {
          fragment.appendChild(buildChatBubbleElement(msg, currentChatUserId));
        }
      });
      chatMessagesList.prepend(fragment);
      chatScroll.scrollTop = chatScroll.scrollHeight - prevHeight;

      if (data.hasMore && data.nextBefore) {
        loadOlderBtn.dataset.nextBefore = data.nextBefore;
        loadOlderBtn.disabled = false;
        loadOlderBtn.textContent = 'Load older messages';
      } else {
        loadOlderBtn.closest('.chat-load-more-wrap')?.remove();
      }
    } catch {
      loadOlderBtn.disabled = false;
      loadOlderBtn.textContent = 'Load older messages';
    }
  });
}

const hasNavBadges = Boolean(document.querySelector('[data-unread-messages-badge]'));
if (hasNavBadges && typeof io === 'function') {
  const socket = io({ withCredentials: true });

  socket.on('connect', () => {
    if (activeConvId) {
      socket.emit('conversation:join', activeConvId);
    }
  });

  socket.on('message:new', async (msg) => {
    if (!msg || msg.conversationId !== activeConvId) return;
    appendChatMessage(msg);
    const isIncoming = msg.senderId !== currentChatUserId;
    if (isIncoming && document.visibilityState === 'visible') {
      try {
        const res = await fetch(`/messages/${activeConvId}/read`, {
          method: 'POST',
          headers: csrfFetchHeaders({ Accept: 'application/json', 'X-Requested-With': 'fetch' }),
        });
        if (res.ok) {
          const counts = await res.json();
          syncUnreadMessagesBadges(counts.unreadMessageCount);
          syncUnreadBadges(counts.unreadNotificationCount);
          updateInboxRowPreview({
            conversationId: activeConvId,
            preview: msg.text.slice(0, 140),
            isMine: false,
            clearUnread: true,
          });
        }
      } catch {}
    }
  });

  socket.on('conversation:read', (payload) => {
    if (!payload || payload.conversationId !== activeConvId) return;
    if (payload.readerId !== currentChatUserId && chatMessagesList) {
      chatMessagesList.querySelectorAll('[data-read-status]').forEach((el) => {
        el.textContent = ' · Read';
      });
    }
  });

  socket.on('inbox:update', (payload) => {
    if (!payload) return;
    if (typeof payload.unreadMessageCount === 'number') {
      syncUnreadMessagesBadges(payload.unreadMessageCount);
    }
    if (typeof payload.unreadNotificationCount === 'number') {
      syncUnreadBadges(payload.unreadNotificationCount);
    }
    if (inboxList) {
      const existing = inboxList.querySelector(`[data-inbox-item="${payload.conversationId}"]`);
      if (!existing && payload.otherUser) {
        document.querySelector('[data-inbox-empty]')?.remove();
        const li = document.createElement('li');
        li.className = 'inbox-item is-unread';
        li.dataset.inboxItem = payload.conversationId;

        const link = document.createElement('a');
        link.className = 'inbox-link';
        link.href = `/messages/${payload.conversationId}`;

        const avatar = document.createElement('span');
        avatar.className = 'avatar avatar-small';
        if (payload.otherUser.avatar) {
          const img = document.createElement('img');
          img.src = payload.otherUser.avatar;
          img.alt = '';
          avatar.appendChild(img);
        } else {
          avatar.textContent = (payload.otherUser.name || payload.otherUser.username || '?').charAt(0).toUpperCase();
        }

        const copy = document.createElement('span');
        copy.className = 'inbox-copy';

        const top = document.createElement('span');
        top.className = 'inbox-row-top';
        const strong = document.createElement('strong');
        strong.textContent = payload.otherUser.name || payload.otherUser.username;
        const timeEl = document.createElement('time');
        timeEl.className = 'inbox-time';
        timeEl.textContent = new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric', year: 'numeric' }).format(new Date());
        top.append(strong, timeEl);

        const bottom = document.createElement('span');
        bottom.className = 'inbox-row-bottom';
        const previewEl = document.createElement('span');
        previewEl.className = 'inbox-preview';
        previewEl.dataset.inboxPreview = '';
        previewEl.textContent = payload.preview || 'New message';
        const unreadPill = document.createElement('span');
        unreadPill.className = 'inbox-unread-pill';
        unreadPill.dataset.inboxUnread = '';
        unreadPill.textContent = '1';
        bottom.append(previewEl, unreadPill);

        copy.append(top, bottom);
        link.append(avatar, copy);
        li.appendChild(link);
        inboxList.prepend(li);
        return;
      }
      const isActive = payload.conversationId === activeConvId;
      const isMine = currentChatUserId ? payload.senderId === currentChatUserId : false;
      updateInboxRowPreview({
        conversationId: payload.conversationId,
        preview: payload.preview,
        isMine,
        incrementUnread: !isActive && !isMine,
      });
    }
  });
}

document.addEventListener('click', async (event) => {
  const shareBtn = event.target.closest('[data-share-btn]');
  if (!shareBtn) return;
  closeAllPostMenus();

  const rawPath = shareBtn.dataset.shareUrl || '/';
  const shareUrl = new URL(rawPath, window.location.origin).href;
  const shareTitle = shareBtn.dataset.shareTitle || 'Frame';

  if (navigator.share) {
    try {
      await navigator.share({ title: shareTitle, url: shareUrl });
      return;
    } catch (error) {
      if (error?.name === 'AbortError') return;
    }
  }

  try {
    await navigator.clipboard.writeText(shareUrl);
    showStatusNotice('Post link copied to clipboard.', 'success');
  } catch {
    showStatusNotice(`Share link: ${shareUrl}`, 'success');
  }
});

const googleAuthWrap = document.querySelector('[data-google-auth]');
if (googleAuthWrap) {
  const clientId = googleAuthWrap.dataset.googleClientId?.trim() || '';
  const slot = googleAuthWrap.querySelector('[data-google-btn-slot]');
  const fallbackBtn = googleAuthWrap.querySelector('[data-google-fallback-btn]');
  const errorEl = googleAuthWrap.querySelector('.google-auth-error');

  const showGoogleError = (message) => {
    if (!errorEl) return;
    errorEl.textContent = message;
    errorEl.hidden = false;
  };

  fallbackBtn?.addEventListener('click', () => {
    if (!clientId) {
      showGoogleError('Continue with Google is not configured yet. Set GOOGLE_CLIENT_ID in .env.');
      return;
    }
    if (window.google?.accounts?.id) {
      window.google.accounts.id.prompt();
    } else {
      showGoogleError('Google Sign-In could not load right now. Please try email sign-in or refresh the page.');
    }
  });

  if (clientId && slot) {
    const handleCredentialResponse = async (response) => {
      if (errorEl) errorEl.hidden = true;
      try {
        const res = await fetch('/auth/google', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json',
            'X-Requested-With': 'fetch',
          },
          body: JSON.stringify({ credential: response?.credential || '' }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(data.error || 'Google sign-in failed.');
        }
        window.location.assign(data.redirectUrl || '/');
      } catch (error) {
        showGoogleError(error.message || 'Google sign-in failed.');
      }
    };

    const initGoogleButton = () => {
      if (!window.google?.accounts?.id) return false;
      const isDark = document.documentElement.dataset.resolvedTheme === 'dark';
      window.google.accounts.id.initialize({
        client_id: clientId,
        callback: handleCredentialResponse,
      });
      const width = Math.min(360, Math.max(220, Math.round(googleAuthWrap.clientWidth || 320)));
      window.google.accounts.id.renderButton(slot, {
        type: 'standard',
        theme: isDark ? 'filled_black' : 'outline',
        size: 'large',
        text: 'continue_with',
        shape: 'pill',
        width,
      });
      if (fallbackBtn) fallbackBtn.hidden = true;
      return true;
    };

    if (!initGoogleButton()) {
      let attempts = 0;
      const timer = window.setInterval(() => {
        attempts += 1;
        if (initGoogleButton() || attempts >= 25) {
          window.clearInterval(timer);
          if (!slot.hasChildNodes() && fallbackBtn) {
            fallbackBtn.hidden = false;
          }
        }
      }, 200);
    }
  }
}
