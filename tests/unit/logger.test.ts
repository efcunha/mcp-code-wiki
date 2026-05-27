import { describe, it, expect, vi } from 'vitest';
import {
  createLogger,
  isSensitiveParam,
  filterSensitiveParams,
  resolveLogLevel,
} from '../../src/utils/logger.js';

describe('logger', () => {
  describe('isSensitiveParam', () => {
    it('detects "secret" in parameter name', () => {
      expect(isSensitiveParam('clientSecret')).toBe(true);
    });

    it('detects "password" in parameter name', () => {
      expect(isSensitiveParam('userPassword')).toBe(true);
    });

    it('detects "token" in parameter name', () => {
      expect(isSensitiveParam('accessToken')).toBe(true);
    });

    it('detects "key" in parameter name', () => {
      expect(isSensitiveParam('apiKey')).toBe(true);
    });

    it('is case-insensitive', () => {
      expect(isSensitiveParam('API_KEY')).toBe(true);
      expect(isSensitiveParam('SECRET_VALUE')).toBe(true);
      expect(isSensitiveParam('AuthToken')).toBe(true);
    });

    it('returns false for non-sensitive names', () => {
      expect(isSensitiveParam('repoUrl')).toBe(false);
      expect(isSensitiveParam('query')).toBe(false);
      expect(isSensitiveParam('toolName')).toBe(false);
    });
  });

  describe('filterSensitiveParams', () => {
    it('redacts sensitive parameters', () => {
      const meta = {
        repoUrl: 'https://github.com/owner/repo',
        apiKey: 'sk-12345',
        token: 'abc123',
      };
      const filtered = filterSensitiveParams(meta);
      expect(filtered.repoUrl).toBe('https://github.com/owner/repo');
      expect(filtered.apiKey).toBe('[REDACTED]');
      expect(filtered.token).toBe('[REDACTED]');
    });

    it('preserves non-sensitive parameters', () => {
      const meta = { toolName: 'analyze_repo', duration: 150 };
      const filtered = filterSensitiveParams(meta);
      expect(filtered).toEqual(meta);
    });
  });

  describe('resolveLogLevel', () => {
    it('returns "info" when value is undefined', () => {
      const write = vi.fn();
      expect(resolveLogLevel(undefined, write)).toBe('info');
      expect(write).not.toHaveBeenCalled();
    });

    it('returns "info" when value is empty string', () => {
      const write = vi.fn();
      expect(resolveLogLevel('', write)).toBe('info');
      expect(write).not.toHaveBeenCalled();
    });

    it('returns valid log levels as-is', () => {
      const write = vi.fn();
      expect(resolveLogLevel('debug', write)).toBe('debug');
      expect(resolveLogLevel('info', write)).toBe('info');
      expect(resolveLogLevel('warn', write)).toBe('warn');
      expect(resolveLogLevel('error', write)).toBe('error');
      expect(write).not.toHaveBeenCalled();
    });

    it('handles case-insensitive input', () => {
      const write = vi.fn();
      expect(resolveLogLevel('DEBUG', write)).toBe('debug');
      expect(resolveLogLevel('Info', write)).toBe('info');
      expect(write).not.toHaveBeenCalled();
    });

    it('falls back to "info" and emits warning for unrecognized value', () => {
      const write = vi.fn();
      const result = resolveLogLevel('verbose', write);
      expect(result).toBe('info');
      expect(write).toHaveBeenCalledTimes(1);
      const output = write.mock.calls[0][0];
      const parsed = JSON.parse(output.trim());
      expect(parsed.level).toBe('warn');
      expect(parsed.message).toContain('verbose');
      expect(parsed.message).toContain('falling back to "info"');
    });
  });

  describe('createLogger', () => {
    it('outputs valid JSON to the writer', () => {
      const output: string[] = [];
      const logger = createLogger('debug', (data) => output.push(data));

      logger.info('test message');

      expect(output).toHaveLength(1);
      const entry = JSON.parse(output[0]);
      expect(entry.timestamp).toBeDefined();
      expect(entry.level).toBe('info');
      expect(entry.message).toBe('test message');
    });

    it('includes ISO 8601 timestamp', () => {
      const output: string[] = [];
      const logger = createLogger('debug', (data) => output.push(data));

      logger.info('test');

      const entry = JSON.parse(output[0]);
      // ISO 8601 format check
      expect(new Date(entry.timestamp).toISOString()).toBe(entry.timestamp);
    });

    it('includes metadata in log entry', () => {
      const output: string[] = [];
      const logger = createLogger('debug', (data) => output.push(data));

      logger.info('tool invoked', { toolName: 'analyze_repo', duration: 150 });

      const entry = JSON.parse(output[0]);
      expect(entry.toolName).toBe('analyze_repo');
      expect(entry.duration).toBe(150);
    });

    it('filters sensitive parameters from metadata', () => {
      const output: string[] = [];
      const logger = createLogger('debug', (data) => output.push(data));

      logger.info('request', {
        repoUrl: 'https://github.com/owner/repo',
        apiKey: 'secret-value',
        authToken: 'bearer-xyz',
      });

      const entry = JSON.parse(output[0]);
      expect(entry.repoUrl).toBe('https://github.com/owner/repo');
      expect(entry.apiKey).toBe('[REDACTED]');
      expect(entry.authToken).toBe('[REDACTED]');
    });

    it('respects log level filtering - info level suppresses debug', () => {
      const output: string[] = [];
      const logger = createLogger('info', (data) => output.push(data));

      logger.debug('should not appear');
      logger.info('should appear');

      expect(output).toHaveLength(1);
      expect(JSON.parse(output[0]).message).toBe('should appear');
    });

    it('respects log level filtering - error level suppresses lower levels', () => {
      const output: string[] = [];
      const logger = createLogger('error', (data) => output.push(data));

      logger.debug('no');
      logger.info('no');
      logger.warn('no');
      logger.error('yes');

      expect(output).toHaveLength(1);
      expect(JSON.parse(output[0]).level).toBe('error');
    });

    it('debug level allows all messages', () => {
      const output: string[] = [];
      const logger = createLogger('debug', (data) => output.push(data));

      logger.debug('d');
      logger.info('i');
      logger.warn('w');
      logger.error('e');

      expect(output).toHaveLength(4);
    });

    it('falls back to info and warns on unrecognized level', () => {
      const output: string[] = [];
      const logger = createLogger('verbose', (data) => output.push(data));

      // The warning should have been emitted during creation
      expect(output.length).toBeGreaterThanOrEqual(1);
      const warningEntry = JSON.parse(output[0]);
      expect(warningEntry.level).toBe('warn');
      expect(warningEntry.message).toContain('verbose');

      // Logger should behave as "info" level
      output.length = 0;
      logger.debug('should not appear');
      logger.info('should appear');

      expect(output).toHaveLength(1);
      expect(JSON.parse(output[0]).message).toBe('should appear');
    });

    it('defaults to info level when no level provided', () => {
      const output: string[] = [];
      const logger = createLogger(undefined, (data) => output.push(data));

      logger.debug('no');
      logger.info('yes');

      expect(output).toHaveLength(1);
      expect(JSON.parse(output[0]).message).toBe('yes');
    });
  });
});
