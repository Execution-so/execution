import { Request } from "express";

/**
 * Safely extract a string parameter from the request.
 * Returns undefined if the param is not present or is an array.
 */
export function getParam(req: Request, name: string): string | undefined {
  const value = req.params[name];
  return typeof value === "string" ? value : undefined;
}

/**
 * Get a required param or throw.
 */
export function requireParam(req: Request, name: string): string {
  const value = getParam(req, name);
  if (!value) {
    throw new Error(`Missing required parameter: ${name}`);
  }
  return value;
}

/**
 * Get a header value as a string.
 */
export function getHeader(req: Request, name: string): string | undefined {
  const value = req.headers[name];
  return typeof value === "string" ? value : undefined;
}
