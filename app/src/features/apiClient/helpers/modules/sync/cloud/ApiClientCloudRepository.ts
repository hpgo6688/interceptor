import { ApiClientCloudMeta, ApiClientRepositoryInterface, RepoType } from "../interfaces";
import { BackendApiClientRecordsSync } from "./services/BackendApiClientRecordsSync";
import { BackendEnvSync } from "./services/BackendEnvSync";

export class ApiClientCloudRepository implements ApiClientRepositoryInterface {
  readonly repoType = RepoType.CLOUD;
  environmentVariablesRepository: BackendEnvSync;
  apiClientRecordsRepository: BackendApiClientRecordsSync;

  constructor(meta: ApiClientCloudMeta) {
    this.environmentVariablesRepository = new BackendEnvSync(meta);
    this.apiClientRecordsRepository = new BackendApiClientRecordsSync(meta);
  }

  async validateConnection() {
    return { isValid: true };
  }
}
