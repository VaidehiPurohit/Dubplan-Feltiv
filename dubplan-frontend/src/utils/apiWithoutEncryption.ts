import axios from 'axios';

// Mirrors FeltivFront's src/utils/apiWithoutEncryption.ts shape (plain axios
// instance, env-driven baseURL, Authorization header, response interceptor
// that unwraps `response.data`). DubPlan has no login flow yet (see the
// plan doc's "Auth seam" subsection), so `token` below reads from a
// localStorage key nothing currently sets — it resolves to an empty string,
// and the Authorization header is simply omitted until real auth lands.
//
// Every call site should import from this module (or from `@utils/api`,
// which re-exports it) rather than calling `fetch`/`axios` directly, so
// repointing the base URL at merge time stays a one-file change.

const token = typeof window !== 'undefined' ? localStorage.getItem('token') : '';

const baseURL =
  process.env.NEXT_PUBLIC_SERVER_URL ??
  'https://dev-content-analyser-webapp-cjh4gjckg0f8gmar.centralindia-01.azurewebsites.net/api/v1/';

const apiInstanceNoEncryption = axios.create({
  baseURL,
  timeout: 3600000,
  withCredentials: false,
  headers: {
    Authorization: token ? `Bearer ${token}` : '',
  },
});

// Request interceptor — no-op today, mirrors FeltivFront's seam for future
// per-request auth/header injection.
apiInstanceNoEncryption.interceptors.request.use(
  (config) => config,
  (error) => Promise.reject(error)
);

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
