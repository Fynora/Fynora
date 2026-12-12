package com.finora.security.crypto;

import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.context.annotation.Configuration;

import java.util.ArrayList;
import java.util.List;

/** Which tables write encrypted copies (FYN-05 phase 3a). Empty, the default, means none. */
@Configuration
@ConfigurationProperties(prefix = "finora.security.row-encryption")
public class RowEncryptionProperties {

    private List<String> dualWriteTables = new ArrayList<>();

    public List<String> getDualWriteTables() { return dualWriteTables; }
    public void setDualWriteTables(List<String> dualWriteTables) { this.dualWriteTables = dualWriteTables; }
}
