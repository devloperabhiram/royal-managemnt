// Grand Royale Palace PMS — Self-Coded C++17 Native Yield & Bitmask Availability Engine
// Zero 3rd-party libraries: pure C++17 STL.

#include <iostream>
#include <iomanip>
#include <sstream>
#include <string>
#include <vector>
#include <cstdint>
#include <chrono>
#include <cmath>

struct GstResult {
    double baseAmount;
    double gstRate;
    double cgst;
    double sgst;
    double grandTotal;
};

// Indian Hotel GST Slab Calculator: < 7500 -> 12%, >= 7500 -> 18%
GstResult computeGstBreakdown(double nightlyRate, int nights, double fbCharges, double threshold = 7500.0) {
    double roomBase = nightlyRate * nights;
    double roomGstRate = (nightlyRate >= threshold) ? 18.0 : 12.0;
    double roomTax = std::round(roomBase * (roomGstRate / 100.0));
    double fbTax = std::round(fbCharges * 0.05); // 5% Restaurant GST
    double totalTax = roomTax + fbTax;
    double totalBase = roomBase + fbCharges;
    return { totalBase, roomGstRate, totalTax / 2.0, totalTax / 2.0, totalBase + totalTax };
}

// 64-bit bitmask collision check for 60-day booking horizon
bool checkBitmaskCollision(uint64_t existingMask, int startOffset, int nights) {
    if (startOffset < 0 || startOffset + nights > 63) return true;
    uint64_t reqMask = ((1ULL << nights) - 1ULL) << startOffset;
    return (existingMask & reqMask) != 0ULL;
}

int main(int argc, char* argv[]) {
    auto t0 = std::chrono::high_resolution_clock::now();

    double rate = 8500.0;
    int nights = 3;
    double fb = 3200.0;
    int occupied = 52;
    int totalRooms = 80;

    if (argc >= 4) {
        rate = std::stod(argv[1]);
        nights = std::stoi(argv[2]);
        fb = std::stod(argv[3]);
    }
    if (argc >= 6) {
        occupied = std::stoi(argv[4]);
        totalRooms = std::stoi(argv[5]);
    }

    GstResult gst = computeGstBreakdown(rate, nights, fb);

    // Benchmark 10,000 bitmask room availability checks
    uint64_t sampleMask = 0b00000111001100ULL;
    int collisions = 0;
    for (int i = 0; i < 10000; ++i) {
        if (checkBitmaskCollision(sampleMask, i % 16, 2)) collisions++;
    }

    double occPct = (totalRooms > 0) ? (100.0 * occupied / totalRooms) : 0.0;
    double revpar = (totalRooms > 0) ? (occupied * rate / totalRooms) : 0.0;

    auto t1 = std::chrono::high_resolution_clock::now();
    auto us = std::chrono::duration_cast<std::chrono::microseconds>(t1 - t0).count();

    std::cout << std::fixed << std::setprecision(2)
              << "{"
              << "\"engine\":\"GrandRoyale-CPP17-NativeEngine\","
              << "\"status\":\"READY\","
              << "\"executionMicros\":" << us << ","
              << "\"bitmaskBenchChecks\":10000,"
              << "\"bitmaskCollisionsDetected\":" << collisions << ","
              << "\"occupancyPct\":" << occPct << ","
              << "\"projectedRevPAR\":" << revpar << ","
              << "\"gstCalculation\":{"
              << "\"baseAmount\":" << gst.baseAmount << ","
              << "\"roomGstRate\":" << gst.gstRate << ","
              << "\"cgst\":" << gst.cgst << ","
              << "\"sgst\":" << gst.sgst << ","
              << "\"grandTotal\":" << gst.grandTotal
              << "}"
              << "}" << std::endl;

    return 0;
}
