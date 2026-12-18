/* Grand Royale Palace PMS — Pure C99 Fast Tariff & Folio Checksum Engine */
#include <stdio.h>
#include <stdlib.h>
#include <stdint.h>

static uint32_t fnv1a_checksum(const char* s) {
    uint32_t hash = 2166136261u;
    while (*s) {
        hash ^= (uint8_t)(*s++);
        hash *= 16777619u;
    }
    return hash;
}

int main(int argc, char** argv) {
    double base_tariff = (argc > 1) ? atof(argv[1]) : 4500.0;
    double multiplier  = (argc > 2) ? atof(argv[2]) : 1.15;
    const char* ref    = (argc > 3) ? argv[3] : "GR-2026-891";

    double dynamic_rate = base_tariff * multiplier;
    double gst = dynamic_rate * (dynamic_rate >= 7500.0 ? 0.18 : 0.12);
    uint32_t checksum = fnv1a_checksum(ref);

    printf(
        "{\"engine\":\"GrandRoyale-C99-TariffKernel\",\"ref\":\"%s\",\"dynamicRate\":%.2f,\"gst\":%.2f,\"total\":%.2f,\"checksum\":\"%08X\"}\n",
        ref, dynamic_rate, gst, dynamic_rate + gst, checksum
    );
    return 0;
}
