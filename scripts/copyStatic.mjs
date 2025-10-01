#!/usr/bin/env node
import { cp, rm, stat } from 'node:fs/promises';
import { resolve } from 'node:path';

const sourceDir = resolve('public');
const destinationDir = resolve('dist/public');

async function ensureSourceExists() {
  try {
    await stat(sourceDir);
  } catch (error) {
    console.error(`Static assets directory not found at ${sourceDir}`);
    throw error;
  }
}

async function copyStaticAssets() {
  await ensureSourceExists();
  await rm(destinationDir, { recursive: true, force: true });
  await cp(sourceDir, destinationDir, { recursive: true });
  console.log(`Copied static assets to ${destinationDir}`);
}

copyStaticAssets().catch((error) => {
  console.error('Failed to copy static assets:', error);
  process.exitCode = 1;
});
