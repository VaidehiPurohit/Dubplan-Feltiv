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

const apiInstanceNoEncryption = axios.create({
  baseURL,
  timeout: 3600000,
  withCredentials: true,
});

apiInstanceNoEncryption.interceptors.request.use((config) => {
  console.log("document.cookie:", document.cookie);

  const csrfToken = getCookie("csrftoken");
  console.log("csrfToken =", csrfToken);

  config.withCredentials = true;

  if (csrfToken) {
    config.headers = config.headers ?? {};
    config.headers["X-CSRFToken"] = csrfToken;
  }

  console.log("Headers being sent:", config.headers);

  return config;
});

// Response interceptor — unwraps `response.data` so call sites can do
// `const series = await apiInstanceNoEncryption.get('dubbing/series/')`
// directly, matching FeltivFront's convention.
apiInstanceNoEncryption.interceptors.response.use(
  (response) => response?.data,
  (error) => {
    if (error.code === 'ECONNABORTED') {
      return Promise.reject(error);
    }
    return Promise.reject(error);
  }
);

export default apiInstanceNoEncryption;
