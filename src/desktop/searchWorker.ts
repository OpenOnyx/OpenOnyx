import { createBatchSearch, type SearchRequest } from './vault-search';

const search = createBatchSearch();
self.onmessage = (event: MessageEvent<SearchRequest>) => {
  try {
    self.postMessage({ hits: search(event.data) });
  } catch (error) {
    self.postMessage({ error: String(error) });
  }
};
