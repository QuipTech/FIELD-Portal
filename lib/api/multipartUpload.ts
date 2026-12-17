import { refreshAccessToken } from "../auth/refreshAccessToken";
import { API_BASE_URL, ApiError, CLIENT_HEADERS, extractErrorMessage } from "./httpClient";

const NETWORK_ERROR_MESSAGE = "Couldn't reach the server. Check your connection and try again.";

interface MultipartUploadOptions {
  accessToken: string;
  file: File;
  fields?: Record<string, string | undefined>;
  onProgress?: (fraction: number) => void;
}

const parseResponseBody = (responseText: string): unknown => {
  try {
    return JSON.parse(responseText) as unknown;
  } catch {
    return null;
  }
};

const sendForm = (
  path: string,
  accessToken: string,
  form: FormData,
  onProgress?: (fraction: number) => void,
  signal?: AbortSignal,
): Promise<{ status: number; body: unknown }> =>
  new Promise((resolve, reject) => {
    const cancelled = () => new ApiError("Upload cancelled.", 0);
    if (signal?.aborted) return reject(cancelled());
    const request = new XMLHttpRequest();
    request.open("POST", `${API_BASE_URL}${path}`);
    request.setRequestHeader("Authorization", `Bearer ${accessToken}`);
    Object.entries(CLIENT_HEADERS).forEach(([name, value]) => request.setRequestHeader(name, value));
    request.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress?.(event.loaded / event.total);
    };
    request.onload = () => resolve({ status: request.status, body: parseResponseBody(request.responseText) });
    request.onerror = () => reject(new ApiError(NETWORK_ERROR_MESSAGE, 0));
    const abort = () => request.abort();
    signal?.addEventListener("abort", abort);
    request.onabort = () => reject(cancelled());
    request.onloadend = () => signal?.removeEventListener("abort", abort);
    request.send(form);
  });

// POSTs multipart/form-data to a FIELD API endpoint. XHR rather than fetch
// because fetch can't report upload progress. An expired access token is
// refreshed and the upload sent once more, as apiRequest does. Errors
// surface as ApiError, so toApiErrorMessage handles them.
export const uploadFormData = async <TResponse>(
  path: string,
  accessToken: string,
  form: FormData,
  onProgress?: (fraction: number) => void,
  signal?: AbortSignal,
): Promise<TResponse> => {
  let response = await sendForm(path, accessToken, form, onProgress, signal);
  if (response.status === 401) {
    const refreshed = await refreshAccessToken();
    if (refreshed) response = await sendForm(path, refreshed, form, onProgress, signal);
  }
  if (response.status >= 200 && response.status < 300) return response.body as TResponse;
  throw new ApiError(extractErrorMessage(response.body), response.status);
};

// A file (field "file") plus optional text fields.
export const uploadMultipart = <TResponse>(path: string, options: MultipartUploadOptions): Promise<TResponse> => {
  const form = new FormData();
  Object.entries(options.fields ?? {}).forEach(([name, value]) => value !== undefined && form.append(name, value));
  form.append("file", options.file);
  return uploadFormData<TResponse>(path, options.accessToken, form, options.onProgress);
};
