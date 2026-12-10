const PRODUCTION_ORIGIN = 'https://xareable.com';
const PROXY_UPLOAD = '/api/uploads/direct';
const PAGE_SIZE = 12;
const MAX_PAGE = 1_000_000;
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const R2_HOST = /^(?:[a-z0-9-]+\.)?[a-f0-9]{32}\.r2\.cloudflarestorage\.com$/i;
const IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const WORKSPACE_ROLES = new Set(['owner', 'manager', 'creator', 'viewer']);
const PUBLICATION_STATES = new Set(['sending', 'submitted', 'published', 'partial', 'failed', 'unknown']);

export class WorkspaceApiError extends Error {
  constructor(message, status) {
    super(message);
    this.name = 'WorkspaceApiError';
    this.status = status;
  }
}

function invalidResponse() {
  return new WorkspaceApiError('Xareable returned an unexpected response. Verify the API is available and compatible.');
}

function urlOf(value) {
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value);
    return url.username || url.password ? null : url;
  } catch {
    return null;
  }
}

function isLoopback(url) {
  return ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
}

function validateOrigin(value) {
  const url = urlOf(value);
  if (!url || url.pathname !== '/' || url.search || url.hash) {
    throw new WorkspaceApiError('Configure Xareable with an origin and no path, credentials, query, or fragment.');
  }
  const local = isLoopback(url) && ['http:', 'https:'].includes(url.protocol);
  if (url.origin !== PRODUCTION_ORIGIN && !local) {
    throw new WorkspaceApiError('Use https://xareable.com or a loopback Xareable test server.');
  }
  return url;
}

function validateImageUrl(value) {
  const url = urlOf(value);
  if (!url || url.protocol !== 'https:' || value.length > 2048) {
    throw new WorkspaceApiError('Use the HTTPS image URL returned by the Xareable upload.');
  }
  return value;
}

function validateCarouselUrls(imageUrl, imageUrls) {
  if (imageUrls === undefined || imageUrls === null) return imageUrls;
  if (!Array.isArray(imageUrls) || imageUrls.length < 2 || imageUrls.length > 10
      || new Set(imageUrls).size !== imageUrls.length) {
    throw new WorkspaceApiError('Provide between 2 and 10 distinct carousel image URLs in slide order.');
  }
  if (imageUrls[0] !== imageUrl) throw new WorkspaceApiError('Use the first carousel slide as the cover image.');
  return imageUrls.map(validateImageUrl);
}

function encodePage(page) {
  return Buffer.from(String(page)).toString('base64url');
}

function decodePage(cursor) {
  if (cursor === undefined) return 1;
  if (typeof cursor === 'string' && /^[a-z0-9_-]{2,10}$/i.test(cursor)) {
    const page = Number(Buffer.from(cursor, 'base64url').toString());
    if (Number.isInteger(page) && page >= 1 && page <= MAX_PAGE && encodePage(page) === cursor) return page;
  }
  throw new WorkspaceApiError('Use the next_cursor value returned by list posts. Omit it to start from the first page.');
}

function postFromResponse(post) {
  if (!post || typeof post.id !== 'string' || !UUID.test(post.id) || typeof post.caption !== 'string' || typeof post.created_at !== 'string') {
    throw invalidResponse();
  }
  const status = post.publication_status ?? null;
  if (status !== null && !PUBLICATION_STATES.has(status)) throw invalidResponse();
  const imageUrl = post.image_url === null ? null : validateImageUrl(post.image_url);
  const imageUrls = validateCarouselUrls(imageUrl, post.image_urls);
  return {
    id: post.id,
    caption: post.caption,
    image_url: imageUrl,
    ...(imageUrls === undefined ? {} : { image_urls: imageUrls }),
    created_at: post.created_at,
    publication_status: status,
  };
}

function responseError(status, operation) {
  const messages = {
    400: 'Xareable rejected the draft or upload input. Check the caption, image, and identifiers.',
    401: 'Xareable authorization is missing or expired. Start the MCP with a valid user access token.',
    403: 'Your Xareable workspace role does not allow this operation.',
    404: 'The Xareable workspace or draft was not found, or the signed-in user does not have access.',
    409: 'Xareable rejected the draft change. List the posts to check for an existing ID or publication before retrying.',
    413: 'Xareable rejected the upload size. Use an image no larger than 5 MB.',
    429: 'Xareable is rate limiting requests. Wait before trying again.',
  };
  return new WorkspaceApiError(messages[status] ?? operationFailure(operation), status);
}

function operationFailure(operation) {
  if (operation === 'create the draft' || operation === 'update the draft') {
    return `The request to ${operation} did not return a confirmed result. Check the post list before retrying with the same draft ID and image URLs.`;
  }
  return `Xareable could not ${operation}. Check the connection and try again.`;
}

export function createWorkspaceClient({
  token,
  workspaceSlug = 'simulagol',
  apiOrigin = PRODUCTION_ORIGIN,
  fetchImpl = fetch,
}) {
  const base = validateOrigin(apiOrigin);
  if (typeof workspaceSlug !== 'string' || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(workspaceSlug)) {
    throw new WorkspaceApiError('Configure a valid Xareable workspace slug.');
  }

  async function request(path, operation, { method = 'GET', body } = {}) {
    if (typeof token !== 'string' || !token.trim() || /\s/.test(token)) {
      throw new WorkspaceApiError('Set XAREABLE_ACCESS_TOKEN to an authorized Xareable user access token.', 401);
    }
    let response;
    try {
      response = await fetchImpl(new URL(path, base), {
        method,
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/json',
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        redirect: 'error',
        signal: AbortSignal.timeout(20_000),
      });
    } catch {
      throw new WorkspaceApiError(operationFailure(operation));
    }
    if (!response.ok) throw responseError(response.status, operation);
    try {
      return await response.json();
    } catch {
      throw new WorkspaceApiError(operationFailure(operation));
    }
  }

  async function getWorkspace() {
    const result = await request('/api/workspaces', 'list your workspaces');
    if (!Array.isArray(result?.workspaces)) throw invalidResponse();
    if (result.schemaReady === false) throw new WorkspaceApiError('The Xareable workspace API is not ready.');
    const matches = result.workspaces.filter(workspace => workspace?.slug === workspaceSlug && workspace.kind === 'company');
    if (matches.length === 0) {
      throw new WorkspaceApiError('The signed-in Xareable user cannot access the configured company workspace.', 404);
    }
    const [{ id, slug, name, role }] = matches;
    if (matches.length !== 1 || typeof id !== 'string' || !UUID.test(id) || typeof name !== 'string' || !WORKSPACE_ROLES.has(role)) {
      throw invalidResponse();
    }
    return { id, slug, name, role };
  }

  async function listPosts(cursor) {
    const page = decodePage(cursor);
    const { id } = await getWorkspace();
    const result = await request(`/api/workspaces/${id}/posts?page=${page}&view=active`, 'list company posts');
    if (!Array.isArray(result?.posts) || !Number.isSafeInteger(result.totalCount) || result.totalCount < 0) {
      throw invalidResponse();
    }
    return {
      posts: result.posts.map(postFromResponse),
      next_cursor: page < MAX_PAGE && page * PAGE_SIZE < result.totalCount ? encodePage(page + 1) : null,
    };
  }

  async function uploadImage({ bytes, contentType }) {
    if (!Buffer.isBuffer(bytes) || !bytes.length || bytes.length > MAX_IMAGE_BYTES || !IMAGE_TYPES.has(contentType)) {
      throw new WorkspaceApiError('Upload a nonempty PNG, JPEG, or WebP image no larger than 5 MB.');
    }
    const { id: workspaceId } = await getWorkspace();
    const upload = { kind: 'workspace-post-image', workspaceId, contentType };
    const signed = await request('/api/uploads/sign', 'prepare the image upload', {
      method: 'POST', body: { ...upload, contentLength: bytes.length },
    });

    if (signed?.mode === 'proxy' && signed.uploadPath === PROXY_UPLOAD) {
      const result = await request(PROXY_UPLOAD, 'upload the image', {
        method: 'POST', body: { ...upload, data: bytes.toString('base64') },
      });
      return validateImageUrl(result?.publicUrl);
    }

    const destination = urlOf(signed?.uploadUrl);
    const validStorageHost = destination && destination.protocol === 'https:' && !destination.port
      && R2_HOST.test(destination.hostname);
    const localStorage = destination?.origin === base.origin && isLoopback(base);
    if (signed?.mode !== 'presign' || (!validStorageHost && !localStorage) || destination.hash) {
      throw invalidResponse();
    }
    const publicUrl = validateImageUrl(signed.publicUrl);
    const headers = new Headers();
    for (const name of ['Content-Type', 'Cache-Control']) {
      const value = signed.headers?.[name];
      if (typeof value !== 'string' || /[\r\n]/.test(value)) throw invalidResponse();
      headers.set(name, value);
    }
    if (headers.get('Content-Type') !== contentType) throw invalidResponse();

    let response;
    try {
      response = await fetchImpl(destination, {
        method: 'PUT', headers, body: bytes, redirect: 'error', signal: AbortSignal.timeout(45_000),
      });
    } catch {
      throw new WorkspaceApiError('Could not upload the image to Xareable storage. No draft was saved by this upload.');
    }
    if (!response.ok) {
      throw new WorkspaceApiError('Xareable storage refused the image upload. Check the file and try a fresh upload.', response.status);
    }
    return publicUrl;
  }

  async function saveDraft(method, { id, caption, imageUrl, imageUrls }) {
    if (typeof id !== 'string' || !UUID.test(id)) throw new WorkspaceApiError('Supply a valid draft UUID.');
    if (typeof caption !== 'string' || !caption.trim() || caption.trim().length > 2200) {
      throw new WorkspaceApiError('The draft caption must contain 1 to 2200 characters.');
    }
    const draft = {
      caption: caption.trim(),
      image_url: imageUrl === null ? null : validateImageUrl(imageUrl),
      ...(imageUrls === undefined ? {} : { image_urls: validateCarouselUrls(imageUrl, imageUrls) }),
    };
    const workspace = await getWorkspace();
    const path = `/api/workspaces/${workspace.id}/posts`;
    const create = method === 'POST';
    const post = postFromResponse(await request(create ? path : `${path}/${id}`, create ? 'create the draft' : 'update the draft', {
      method, body: create ? { id, ...draft } : draft,
    }));
    if (post.id.toLowerCase() !== id.toLowerCase()) throw invalidResponse();
    if (imageUrls !== undefined && JSON.stringify(post.image_urls) !== JSON.stringify(draft.image_urls)) {
      throw new WorkspaceApiError('Xareable did not confirm the requested carousel media. Check the draft before retrying.');
    }
    const { publication_status, ...saved } = post;
    return saved;
  }

  return {
    getWorkspace,
    listPosts,
    uploadImage,
    createDraft: ({ id, caption, imageUrl = null, imageUrls }) => saveDraft('POST', { id, caption, imageUrl, imageUrls }),
    updateDraft: input => saveDraft('PUT', input),
  };
}
