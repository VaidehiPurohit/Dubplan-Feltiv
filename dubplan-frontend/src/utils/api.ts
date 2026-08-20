import apiInstanceNoEncryption, { fetchCSRFToken, clearCsrfToken } from './apiWithoutEncryption';

// FeltivFront keeps two axios instances: `apiWithoutEncryption.ts` (plain)
// and `api.ts` (the same instance shape, but with request/response
// interceptors that XOR-encrypt request bodies and AES-decrypt response
// bodies against a shared key — see FeltivFront's real
// `src/utils/api.ts:27-90`).
//
// DubPlan has no backend encryption contract yet, so for Phase 0 `api.ts`
// is a plain re-export of the unencrypted instance. This keeps the
// import seam identical to FeltivFront (`import apiInstance from
// '@utils/api'`) so that when DubPlan's Django backend grows the same
// encryption contract, only this file needs to change — no call sites do.
//
// TODO (post-merge / when backend encryption lands): splice in FeltivFront's
// encryption interceptors here, verbatim:
//   - request interceptor: for POST/PUT/PATCH, JSON.stringify(config.data),
//     XOR the UTF-8 bytes against the shared base64 key, base64-encode the
//     result, assign back to config.data.
//   - response interceptor: base64-decode response.data, split off the
//     leading 4-word IV, AES-decrypt the remainder with the shared key,
//     JSON.parse the plaintext, return it in place of response.data.
//   - keep the same "Invalid token" -> clear local auth state -> redirect
//     to origin handling FeltivFront's interceptor does today.
const apiInstance = apiInstanceNoEncryption;

export {
  default,
  fetchCSRFToken,
  clearCsrfToken,
} from "./apiWithoutEncryption";