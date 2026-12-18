package com.grandroyale.hub;

import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpHandler;
import com.sun.net.httpserver.HttpServer;

import java.io.IOException;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.*;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.Executors;

/**
 * Grand Royale Palace PMS — Java Module Hub & Platform Web App Manager
 * Self-coded using JDK stdlib (com.sun.net.httpserver.HttpServer).
 */
public class JavaModuleHub {

    public static class PlatformModule {
        public final String key;
        public final String title;
        public final String ownerDept;
        public final String status;

        public PlatformModule(String key, String title, String ownerDept, String status) {
            this.key = key;
            this.title = title;
            this.ownerDept = ownerDept;
            this.status = status;
        }

        public String toJson() {
            return String.format(
                "{\"key\":\"%s\",\"title\":\"%s\",\"ownerDept\":\"%s\",\"status\":\"%s\"}",
                key, title, ownerDept, status
            );
        }
    }

    private static final Map<String, PlatformModule> MODULE_REGISTRY = new ConcurrentHashMap<>();

    static {
        register("dashboard", "Executive Command Dashboard", "Management", "ACTIVE");
        register("frontdesk", "Front Desk Operations", "Front Office", "ACTIVE");
        register("reservations", "Central Reservations & Tape Chart", "Reservations", "ACTIVE");
        register("rooms", "Room & Dynamic Tariff Manager", "Revenue", "ACTIVE");
        register("guests", "Guest CRM & VIP Loyalty", "Guest Relations", "ACTIVE");
        register("housekeeping", "Housekeeping & Inspection", "Housekeeping", "ACTIVE");
        register("restaurant", "The Courtyard POS & KOT", "F&B", "ACTIVE");
        register("inventory", "Stores & Stock Inventory", "Stores", "ACTIVE");
        register("purchases", "Purchase Orders & GRN", "Procurement", "ACTIVE");
        register("finance", "Cashier Ledger & Night Audit", "Accounts", "ACTIVE");
        register("staff", "Staff Roster & HR Attendance", "HR", "ACTIVE");
        register("maintenance", "Engineering & OOO Maintenance", "Engineering", "ACTIVE");
        register("reports", "Business Analytics & GST Reports", "Management", "ACTIVE");
        register("settings", "Platform Settings & Audit Logs", "Admin", "ACTIVE");
    }

    private static void register(String key, String title, String dept, String status) {
        MODULE_REGISTRY.put(key, new PlatformModule(key, title, dept, status));
    }

    public static String handlePlatformDispatch(String moduleKey, String action) {
        PlatformModule mod = MODULE_REGISTRY.get(moduleKey);
        if (mod == null) {
            return String.format("{\"ok\":false,\"error\":\"Module %s not registered in Java Hub\"}", moduleKey);
        }
        return String.format(
            "{\"ok\":true,\"hub\":\"GrandRoyale-Java-ModuleHub-v1.0\",\"dispatchedModule\":%s,\"action\":\"%s\",\"timestamp\":\"%s\"}",
            mod.toJson(), action, Instant.now().toString()
        );
    }

    public static void main(String[] args) throws IOException {
        if (args.length > 0 && "--cli".equals(args[0])) {
            StringBuilder sb = new StringBuilder();
            sb.append("{\"hub\":\"GrandRoyale-Java-PlatformManager\",\"javaVersion\":\"")
              .append(System.getProperty("java.version"))
              .append("\",\"registeredModules\":").append(MODULE_REGISTRY.size()).append(",\"modules\":[");
            int i = 0;
            for (PlatformModule m : MODULE_REGISTRY.values()) {
                if (i++ > 0) sb.append(",");
                sb.append(m.toJson());
            }
            sb.append("]}");
            System.out.println(sb);
            return;
        }

        int port = Integer.parseInt(System.getenv().getOrDefault("JAVA_HUB_PORT", "8081"));
        HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", port), 0);
        server.createContext("/health", new JsonHandler(exchange ->
            String.format("{\"ok\":true,\"hub\":\"Java Module Hub\",\"javaVersion\":\"%s\",\"modules\":%d}",
                System.getProperty("java.version"), MODULE_REGISTRY.size())
        ));
        server.createContext("/modules", new JsonHandler(exchange -> {
            StringBuilder sb = new StringBuilder("[");
            int idx = 0;
            for (PlatformModule m : MODULE_REGISTRY.values()) {
                if (idx++ > 0) sb.append(",");
                sb.append(m.toJson());
            }
            sb.append("]");
            return "{\"hub\":\"GrandRoyale-Java-PlatformManager\",\"modules\":" + sb + "}";
        }));
        server.createContext("/dispatch", new JsonHandler(exchange -> {
            String query = exchange.getRequestURI().getQuery();
            String mod = "dashboard";
            String act = "health_check";
            if (query != null) {
                for (String p : query.split("&")) {
                    String[] kv = p.split("=");
                    if (kv.length == 2 && "module".equals(kv[0])) mod = kv[1];
                    if (kv.length == 2 && "action".equals(kv[0])) act = kv[1];
                }
            }
            return handlePlatformDispatch(mod, act);
        }));
        server.setExecutor(Executors.newFixedThreadPool(4));
        server.start();
        System.out.println("Java Module Hub running on http://127.0.0.1:" + port);
    }

    @FunctionalInterface
    interface RouteFn {
        String run(HttpExchange ex);
    }

    static class JsonHandler implements HttpHandler {
        private final RouteFn fn;
        JsonHandler(RouteFn fn) { this.fn = fn; }

        @Override
        public void handle(HttpExchange exchange) throws IOException {
            byte[] bytes = fn.run(exchange).getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().set("Content-Type", "application/json; charset=utf-8");
            exchange.sendResponseHeaders(200, bytes.length);
            try (OutputStream os = exchange.getResponseBody()) {
                os.write(bytes);
            }
        }
    }
}
