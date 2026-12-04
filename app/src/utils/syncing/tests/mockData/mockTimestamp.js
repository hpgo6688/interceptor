// fts > lts
export const mockBackendTSExceedsLocalTS = {
  backendTimestamp: 1649100170,
  localTimestamp: 1648019881,
};

// lts>fts
export const mockLocalTSExceedsBackendTS = {
  backendTimestamp: 1648019881,
  localTimestamp: 1649100170,
};

// lts==fts
export const mockLocalTSEqualsBackendTS = {
  backendTimestamp: 1649100170,
  localTimestamp: 1649100170,
};

// !fts
export const mockNullTimestamp = {
  backendTimestamp: null,
  localTimestamp: null,
};

// !local timestamp
export const mockNullLocalTimestamp = {
  backendTimestamp: 1649100170,
  localStorage: null,
};
