export { createGalyaClient, resolveCredentials, GalyaHttp, type GalyaCredentials } from "./client.js";
export { shouldSync, type SyncRules } from "./rules.js";
export {
  toContentObject,
  indexContent,
  deleteContent,
  submitBatch,
  isBatchJobAccepted,
  batchJobFailed,
  batchJobResults,
  getBatchJob,
  ensureUser,
  linkTaste,
  searchTaste,
  rerankTaste,
  askTaste,
  explainTaste,
  attachDocumentIds,
  type CatalogItem,
  type MappedResult,
  type RerankCandidate,
} from "./galya.js";
