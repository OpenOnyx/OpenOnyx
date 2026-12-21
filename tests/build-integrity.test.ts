import { describe, expect, it } from 'vitest';
import fs from 'fs';
import path from 'path';

const rootDir = path.resolve(__dirname, '..');

describe('Build and Packaging Integrity Checks', () => {
  it('should verify package.json uses Tauri without Electron dependencies', () => {
    const pkgPath = path.join(rootDir, 'package.json');
    expect(fs.existsSync(pkgPath)).toBe(true);

    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
    expect(pkg.name).toBe('openonyx');
    expect(pkg.main).toBeUndefined();
    expect(pkg.build).toBeUndefined();
    expect(pkg.devDependencies?.electron).toBeUndefined();
    expect(pkg.devDependencies?.['electron-builder']).toBeUndefined();
    expect(pkg.devDependencies?.['@tauri-apps/cli']).toBeDefined();
    expect(pkg.dependencies?.['@tauri-apps/api']).toBeDefined();
    expect(pkg.scripts?.dev).toContain('tauri.cjs dev');
    expect(pkg.scripts?.package).toContain('tauri.cjs build');
    expect(fs.existsSync(path.join(rootDir, 'electron'))).toBe(false);
    expect(fs.existsSync(path.join(rootDir, 'tsconfig.electron.json'))).toBe(false);
  });

  it('should verify Rust/Tauri configuration and capabilities exist', () => {
    const tauriDir = path.join(rootDir, 'src-tauri');
    expect(fs.existsSync(path.join(tauriDir, 'Cargo.toml'))).toBe(true);
    expect(fs.existsSync(path.join(tauriDir, 'src', 'lib.rs'))).toBe(true);
    expect(fs.existsSync(path.join(tauriDir, 'capabilities', 'default.json'))).toBe(true);

    const conf = JSON.parse(fs.readFileSync(path.join(tauriDir, 'tauri.conf.json'), 'utf8'));
    expect(conf.identifier).toBe('com.openonyx.desktop');
    expect(conf.productName).toBe('OpenOnyx');
    expect(conf.bundle?.active).toBe(true);
    expect(conf.bundle?.resources).toContain('apps-auth.json');
  });

  it('should verify release assets and files exist in the build/ directory', () => {
    const buildDir = path.join(rootDir, 'build');
    expect(fs.existsSync(buildDir)).toBe(true);
    expect(fs.existsSync(path.join(buildDir, 'icon.png'))).toBe(true);
    expect(fs.existsSync(path.join(buildDir, 'icon.ico'))).toBe(true);
    expect(fs.existsSync(path.join(buildDir, 'icon.icns'))).toBe(true);
    expect(fs.existsSync(path.join(buildDir, 'entitlements.mac.plist'))).toBe(true);
  });
});
