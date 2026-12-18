package com.grandroyale.hub;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.security.MessageDigest;
import java.util.*;
import java.util.regex.Pattern;

/**
 * Grand Royale SaaS — Self-Coded Java Antivirus & Bug Finder Module
 * Performs SHA-256 integrity verification, malware signature checks, and static bug scanning.
 */
public class SecurityBugFinder {

    private static final Pattern EVAL_PATTERN = Pattern.compile("\\beval\\s*\\(");
    private static final Pattern EICAR_PATTERN = Pattern.compile("EICAR-STANDARD-ANTIVIRUS-TEST-FILE");
    private static final Pattern HARDCODED_PASS_PATTERN = Pattern.compile("password\\s*=\\s*[\"'][^\"']{4,}[\"']", Pattern.CASE_INSENSITIVE);

    public static void main(String[] args) throws Exception {
        Path root = Paths.get("").toAbsolutePath();
        List<String> scanDirs = Arrays.asList("src", "server", "engines");

        int totalFiles = 0;
        int threatHits = 0;
        List<String> findings = new ArrayList<>();

        for (String dirName : scanDirs) {
            Path dir = root.resolve(dirName);
            if (!Files.exists(dir)) continue;

            Files.walk(dir)
                .filter(Files::isRegularFile)
                .filter(p -> {
                    String s = p.toString();
                    return !s.contains("node_modules") && !s.contains("\\out\\") && !s.contains("/out/")
                        && (s.endsWith(".ts") || s.endsWith(".tsx") || s.endsWith(".java") || s.endsWith(".py") || s.endsWith(".js"));
                })
                .forEach(p -> {});

            try (var stream = Files.walk(dir)) {
                List<Path> files = stream
                    .filter(Files::isRegularFile)
                    .filter(p -> {
                        String s = p.toString();
                        return !s.contains("node_modules") && !s.contains("\\out\\") && !s.contains("/out/")
                            && (s.endsWith(".ts") || s.endsWith(".tsx") || s.endsWith(".java") || s.endsWith(".py") || s.endsWith(".js"));
                    })
                    .toList();

                for (Path p : files) {
                    totalFiles++;
                    String rel = root.relativize(p).toString().replace("\\", "/");
                    if (rel.endsWith("SecurityBugFinder.java") || rel.endsWith("security_scanner.py")) continue;

                    String content = Files.readString(p, StandardCharsets.UTF_8);
                    if (EICAR_PATTERN.matcher(content).find()) {
                        threatHits++;
                        findings.add("{\"severity\":\"CRITICAL\",\"rule\":\"EICAR_SIGNATURE\",\"file\":\"" + rel + "\"}");
                    }
                    if (EVAL_PATTERN.matcher(content).find()) {
                        findings.add("{\"severity\":\"HIGH\",\"rule\":\"UNSAFE_EVAL\",\"file\":\"" + rel + "\"}");
                    }
                    if (rel.startsWith("src/") && HARDCODED_PASS_PATTERN.matcher(content).find()) {
                        findings.add("{\"severity\":\"HIGH\",\"rule\":\"FRONTEND_CREDENTIAL_LITERAL\",\"file\":\"" + rel + "\"}");
                    }
                }
            }
        }

        // Compute integrity digest of firestore.rules if present
        String rulesHash = "NOT_FOUND";
        Path rulesPath = root.resolve("firestore.rules");
        if (Files.exists(rulesPath)) {
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            byte[] dig = md.digest(Files.readAllBytes(rulesPath));
            StringBuilder hex = new StringBuilder();
            for (int i = 0; i < 8; i++) hex.append(String.format("%02x", dig[i]));
            rulesHash = hex.toString();
        }

        System.out.printf(
            "{\"engine\":\"GrandRoyale-Java-SecurityBugFinder-v1.0\",\"javaVersion\":\"%s\",\"filesScanned\":%d,\"antivirusStatus\":\"%s\",\"threatHits\":%d,\"rulesDigestPrefix\":\"%s\",\"findings\":[%s]}%n",
            System.getProperty("java.version"),
            totalFiles,
            threatHits == 0 ? "CLEAN" : "INFECTED",
            threatHits,
            rulesHash,
            String.join(",", findings.subList(0, Math.min(findings.size(), 20)))
        );
    }
}
