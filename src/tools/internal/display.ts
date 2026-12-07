import { isObject } from '@/utils/guards.ts';

export function stringArg(value: unknown, key: string) {
  if (!isObject(value) || !(key in value)) {
    return;
  }
  const item = value[key];
  return typeof item === 'string' ? item : undefined;
}

export function numberDetail(value: unknown, key: string) {
  if (!isObject(value) || !(key in value)) {
    return;
  }
  const item = value[key];
  return typeof item === 'number' ? item : undefined;
}

export function booleanDetail(value: unknown, key: string) {
  if (!isObject(value) || !(key in value)) {
    return;
  }
  const item = value[key];
  return typeof item === 'boolean' ? item : undefined;
}

export function detailValue(value: unknown, key: string) {
  if (!isObject(value) || !(key in value)) {
    return;
  }
  const item = value[key];
  return typeof item === 'number' || typeof item === 'boolean'
    ? item
    : undefined;
}

export function hasKey(value: unknown, key: string) {
  return isObject(value) && key in value;
}
