/** A configuration or location failure that a client can explain without parsing prose. */
export class InteropError extends Error {
  /**
   * @param code stable diagnostic code
   * @param message actionable description
   * @param details optional machine-readable context
   */
  constructor(code, message, details = {}) {
    super(message);
    this.name = 'InteropError';
    this.code = code;
    this.details = details;
  }
}

/** @param issues invalid fields @param configPath file that was read */
export function invalidConfig(issues, configPath) {
  return new InteropError(
    'INTEROP_CONFIG_INVALID',
    `Invalid AgentInterop configuration: ${issues.join('; ')}`,
    { configPath, issues },
  );
}
