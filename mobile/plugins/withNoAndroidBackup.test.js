const { describe, expect, it } = require('@jest/globals');
const { applyNoBackup, fullBackupContentXml, dataExtractionRulesXml } = require('./withNoAndroidBackup');

const DOMAINS = ['root', 'file', 'database', 'sharedpref', 'external'];

describe('applyNoBackup', () => {
  it('turns backup off and points both rule attributes at the no-backup files', () => {
    const application = { $: { 'android:name': '.MainApplication', 'android:allowBackup': 'true' } };

    applyNoBackup(application);

    expect(application.$['android:allowBackup']).toBe('false');
    expect(application.$['android:fullBackupContent']).toBe('@xml/fynora_no_backup_rules');
    expect(application.$['android:dataExtractionRules']).toBe('@xml/fynora_no_data_extraction_rules');
    expect(application.$['android:name']).toBe('.MainApplication');
  });

  it("replaces expo-secure-store's rule files if they are already set", () => {
    const application = {
      $: {
        'android:fullBackupContent': '@xml/secure_store_backup_rules',
        'android:dataExtractionRules': '@xml/secure_store_data_extraction_rules',
      },
    };

    applyNoBackup(application);

    expect(application.$['android:fullBackupContent']).toBe('@xml/fynora_no_backup_rules');
    expect(application.$['android:dataExtractionRules']).toBe('@xml/fynora_no_data_extraction_rules');
  });

  it('works on an application element with no attributes yet', () => {
    const application = {};

    applyNoBackup(application);

    expect(application.$['android:allowBackup']).toBe('false');
  });
});

describe('rule files', () => {
  it('Android 11 and lower: excludes every domain and includes nothing', () => {
    const xml = fullBackupContentXml();

    for (const d of DOMAINS) expect(xml).toContain(`<exclude domain="${d}" path="." />`);
    expect(xml).not.toContain('<include');
    expect(xml).toMatch(/<full-backup-content>[\s\S]*<\/full-backup-content>/);
  });

  it('Android 12 and higher: excludes every domain from both cloud backup and device transfer', () => {
    const xml = dataExtractionRulesXml();
    const cloud = xml.match(/<cloud-backup>([\s\S]*?)<\/cloud-backup>/)?.[1] ?? '';
    const transfer = xml.match(/<device-transfer>([\s\S]*?)<\/device-transfer>/)?.[1] ?? '';

    for (const d of DOMAINS) {
      expect(cloud).toContain(`<exclude domain="${d}" path="." />`);
      expect(transfer).toContain(`<exclude domain="${d}" path="." />`);
    }
    expect(xml).not.toContain('<include');
  });
});
