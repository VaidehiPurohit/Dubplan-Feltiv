import axios from 'axios';

// Mirrors FeltivFront's src/utils/apiWithoutEncryption.ts shape (plain axios
// DubPlan authenticates with Django sessions. The browser owns the session and
// CSRF cookies; no JWT or Bearer token is issued by this backend.
//
// Every call site should import from this module (or from `@utils/api`,
// which re-exports it) rather than calling `fetch`/`axios` directly, so
// repointing the base URL at merge time stays a one-file change.

const baseURL =
  process.env.NEXT_PUBLIC_SERVER_URL ??
  'https://dev-content-analyser-webapp-cjh4gjckg0f8gmar.centralindia-01.azurewebsites.net/api/v1/';

let memoryCsrfToken: string | null = null;

function getCookie(name: string): string | null {
  if (typeof document === 'undefined') return null;
  const value = `; ${document.cookie}`;
  const parts = value.split(`; ${name}=`);
  if (parts.length === 2) {
    const rawVal = parts.pop()?.split(';').shift();
    return rawVal ? decodeURIComponent(rawVal) : null;
  }
  return null;
}

export async function fetchCSRFToken(): Promise<string | null> {
  console.log('[apiWithoutEncryption Debug] fetchCSRFToken() initiated.');
  try {
    const url = "account/csrf/";
    console.log('[apiWithoutEncryption Debug] Sending GET request to:', url);
    const result = await apiInstanceNoEncryption.get<any>(url);
    console.log('[apiWithoutEncryption Debug] Raw result returned from axios get:', result);
    
    // Support both direct response data (from interceptor unwrapping) and nested response data
    const data = result?.data || result;
    const token = data?.csrfToken || data?.csrf_token;
    console.log('[apiWithoutEncryption Debug] Resolved CSRF Token:', token);
    if (token) {
      memoryCsrfToken = token;
    }
    return token;
  } catch (error) {
    console.error('[apiWithoutEncryption Debug] Failed to fetch CSRF token inside fetchCSRFToken():', error);
    return null;
  }
}

export function clearCsrfToken() {
  memoryCsrfToken = null;
}

const apiInstanceNoEncryption = axios.create({
  baseURL,
  timeout: 3600000,
  withCredentials: true,
});

apiInstanceNoEncryption.interceptors.request.use((config) => {
  console.log(`[apiWithoutEncryption Debug] Request Interceptor: Outgoing ${config.method?.toUpperCase()} to ${config.url}`, config);
  config.withCredentials = true;

  const method = config.method?.toUpperCase();
  const isSafeMethod = method && ['GET', 'HEAD', 'OPTIONS', 'TRACE'].includes(method);

  if (!isSafeMethod) {
    const csrfToken = memoryCsrfToken || getCookie('csrftoken');
    console.log('[apiWithoutEncryption Debug] Non-safe method. Appending CSRF Token:', csrfToken);
    if (csrfToken) {
      config.headers = config.headers ?? {};
      config.headers['X-CSRFToken'] = csrfToken;
    }
  }

  return config;
}, (err) => {
  console.error('[apiWithoutEncryption Debug] Request Interceptor Error:', err);
  return Promise.reject(err);
});

// Response interceptor — unwraps `response.data` so call sites can do
// `const series = await apiInstanceNoEncryption.get('dubbing/series/')`
// directly, matching FeltivFront's convention.
apiInstanceNoEncryption.interceptors.response.use(
  (response) => {
    console.log(`[apiWithoutEncryption Debug] Response Interceptor: Successful response from ${response.config?.url}`, response);
    const data = response?.data;
    if (data && typeof data === 'object') {
      const token = data.csrf_token || data.csrfToken;
      if (token && typeof token === 'string') {
        memoryCsrfToken = token;
        console.log('[apiWithoutEncryption Debug] Response Interceptor: Saved CSRF token into memory:', token);
      }
    }
    return data;
  },
  (error) => {
    console.error('[apiWithoutEncryption Debug] Response Interceptor Error:', error);
    if (error.code === 'ECONNABORTED') {
      return Promise.reject(error);
    }
    return Promise.reject(error);
  }
);

export default apiInstanceNoEncryption;
