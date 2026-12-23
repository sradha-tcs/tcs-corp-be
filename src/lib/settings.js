/// <reference types="@fastly/js-compute" />

/*
 * The function's settings from the config store (config/edgeFunctions.yaml configs; locally fastly.toml
 * local_server.config_stores): EDS_ORIGIN (the Edge Delivery origin URL, e.g.
 * https://main--tcs-corp--sradha-tcs.aem.live) and DATA_TTL (seconds the index and sheets are cached at
 * the edge, default 300). Missing settings fall back to the defaults; no value is a secret.
 */
import { ConfigStore } from 'fastly:config-store';

let store;

/** a setting, or the fallback */
export function setting(key, fallback = '') {
  try {
    store = store || new ConfigStore('config_default');
    return store.get(key) ?? fallback;
  } catch {
    return fallback;
  }
}
