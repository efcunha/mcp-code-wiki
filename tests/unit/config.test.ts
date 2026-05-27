import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { envSchema, loadConfig } from '../../src/config.js';

describe('config', () => {
  describe('envSchema', () => {
    it('accepts valid values for all fields', () => {
      const result = envSchema.safeParse({
        LOG_LEVEL: 'debug',
        CACHE_TTL: '600',
        REQUEST_TIMEOUT: '5000',
        MAX_RETRIES: '5',
      });
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.LOG_LEVEL).toBe('debug');
        expect(result.data.CACHE_TTL).toBe(600);
        expect(result.data.REQUEST_TIMEOUT).toBe(5000);
        expect(result.data.MAX_RETRIES).toBe(5);
      }
    });

    it('applies defaults when fields are undefined', () => {
      const result = envSchema.safeParse({});
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.LOG_LEVEL).toBe('info');
        expect(result.data.CACHE_TTL).toBe(300);
        expect(result.data.REQUEST_TIMEOUT).toBe(30000);
        expect(result.data.MAX_RETRIES).toBe(3);
      }
    });

    it('rejects invalid LOG_LEVEL', () => {
      const result = envSchema.safeParse({ LOG_LEVEL: 'verbose' });
      expect(result.success).toBe(false);
    });

    it('rejects CACHE_TTL below 0', () => {
      const result = envSchema.safeParse({ CACHE_TTL: '-1' });
      expect(result.success).toBe(false);
    });

    it('rejects CACHE_TTL above 86400', () => {
      const result = envSchema.safeParse({ CACHE_TTL: '86401' });
      expect(result.success).toBe(false);
    });

    it('rejects REQUEST_TIMEOUT below 1000', () => {
      const result = envSchema.safeParse({ REQUEST_TIMEOUT: '999' });
      expect(result.success).toBe(false);
    });

    it('rejects REQUEST_TIMEOUT above 120000', () => {
      const result = envSchema.safeParse({ REQUEST_TIMEOUT: '120001' });
      expect(result.success).toBe(false);
    });

    it('rejects MAX_RETRIES below 0', () => {
      const result = envSchema.safeParse({ MAX_RETRIES: '-1' });
      expect(result.success).toBe(false);
    });

    it('rejects MAX_RETRIES above 10', () => {
      const result = envSchema.safeParse({ MAX_RETRIES: '11' });
      expect(result.success).toBe(false);
    });

    it('rejects non-integer CACHE_TTL', () => {
      const result = envSchema.safeParse({ CACHE_TTL: 'abc' });
      expect(result.success).toBe(false);
    });

    it('accepts boundary values', () => {
      const result = envSchema.safeParse({
        LOG_LEVEL: 'error',
        CACHE_TTL: '0',
        REQUEST_TIMEOUT: '1000',
        MAX_RETRIES: '0',
      });
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.CACHE_TTL).toBe(0);
        expect(result.data.REQUEST_TIMEOUT).toBe(1000);
        expect(result.data.MAX_RETRIES).toBe(0);
      }
    });

    it('accepts upper boundary values', () => {
      const result = envSchema.safeParse({
        LOG_LEVEL: 'warn',
        CACHE_TTL: '86400',
        REQUEST_TIMEOUT: '120000',
        MAX_RETRIES: '10',
      });
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.CACHE_TTL).toBe(86400);
        expect(result.data.REQUEST_TIMEOUT).toBe(120000);
        expect(result.data.MAX_RETRIES).toBe(10);
      }
    });
  });

  describe('loadConfig', () => {
    const originalEnv = process.env;

    beforeEach(() => {
      process.env = { ...originalEnv };
    });

    afterEach(() => {
      process.env = originalEnv;
    });

    it('returns config with defaults when no env vars set', () => {
      delete process.env.LOG_LEVEL;
      delete process.env.CACHE_TTL;
      delete process.env.REQUEST_TIMEOUT;
      delete process.env.MAX_RETRIES;

      const config = loadConfig();
      expect(config.logLevel).toBe('info');
      expect(config.cacheTtl).toBe(300);
      expect(config.requestTimeout).toBe(30000);
      expect(config.maxRetries).toBe(3);
      expect(config.serverVersion).toBeDefined();
    });

    it('reads values from environment variables', () => {
      process.env.LOG_LEVEL = 'debug';
      process.env.CACHE_TTL = '600';
      process.env.REQUEST_TIMEOUT = '10000';
      process.env.MAX_RETRIES = '5';

      const config = loadConfig();
      expect(config.logLevel).toBe('debug');
      expect(config.cacheTtl).toBe(600);
      expect(config.requestTimeout).toBe(10000);
      expect(config.maxRetries).toBe(5);
    });

    it('exits with non-zero code on invalid LOG_LEVEL', () => {
      process.env.LOG_LEVEL = 'invalid';

      const mockExit = vi.spyOn(process, 'exit').mockImplementation(() => {
        throw new Error('process.exit called');
      });
      const mockStderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);

      expect(() => loadConfig()).toThrow('process.exit called');
      expect(mockExit).toHaveBeenCalledWith(1);
      expect(mockStderr).toHaveBeenCalled();

      mockExit.mockRestore();
      mockStderr.mockRestore();
    });

    it('exits with non-zero code on out-of-range CACHE_TTL', () => {
      process.env.CACHE_TTL = '100000';

      const mockExit = vi.spyOn(process, 'exit').mockImplementation(() => {
        throw new Error('process.exit called');
      });
      const mockStderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);

      expect(() => loadConfig()).toThrow('process.exit called');
      expect(mockExit).toHaveBeenCalledWith(1);

      mockExit.mockRestore();
      mockStderr.mockRestore();
    });
  });
});
