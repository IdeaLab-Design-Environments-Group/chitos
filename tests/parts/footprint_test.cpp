#include <gtest/gtest.h>

#include <algorithm>
#include <stdexcept>

#include "parts/footprint.hpp"
#include "fixtures/designs.hpp"

namespace {

using chitos::testing::fab_footprint;
using chitos::testing::pad_called;

const std::string coin_holder = "Battery-Holder_Coin-Cell_CR2032_Linx_BAT-HLD-001";

TEST(Footprint, Led1206PadsAndCourtyard)
{
    const auto fp = fab_footprint("LED_1206");
    ASSERT_EQ(fp.pads.size(), 2u);
    EXPECT_NEAR((pad_called(fp, "1").pos - pad_called(fp, "2").pos).norm(), 3.4, 1e-9);
    EXPECT_NEAR(pad_called(fp, "1").size.x(), 1.4, 1e-9);
    EXPECT_NEAR(pad_called(fp, "1").size.y(), 1.7, 1e-9);
    EXPECT_NEAR(fp.size.x(), 5.2, 1e-9);
    EXPECT_NEAR(fp.size.y(), 2.2, 1e-9);
    EXPECT_FALSE(fp.cell.has_value());
}

TEST(Footprint, ChipPadsAreReachedFromTheirEnds)
{
    for (const char* name : {"LED_1206", "R_1206", "R_0603", "C_1206", "Diode_Schottky_SOD123"}) {
        const auto fp = fab_footprint(name);
        for (const auto& pad : fp.pads) {
            EXPECT_FALSE(pad.covered) << name;
            EXPECT_NEAR(pad.out.x(), pad.pos.x() < 0 ? -1 : 1, 1e-9) << name << " pad " << pad.name;
        }
    }
}

TEST(Footprint, CoinCellHolderHasTabsAndCoveredPad)
{
    const auto fp = fab_footprint(coin_holder);
    EXPECT_NEAR(pad_called(fp, "1").pos.norm(), 11.45, 1e-9);  // + tab
    EXPECT_NEAR(pad_called(fp, "2").pos.norm(), 0, 1e-9);      // - pad under the cell
    EXPECT_NEAR(pad_called(fp, "2").size.x(), 17.8, 1e-9);
    EXPECT_TRUE(pad_called(fp, "2").round);
    EXPECT_FALSE(pad_called(fp, "1").round);
    EXPECT_GT(fp.size.x(), 2 * 11.45);
    ASSERT_TRUE(fp.cell.has_value());
    EXPECT_NEAR(*fp.cell, 10, 1e-9);
    EXPECT_TRUE(pad_called(fp, "2").covered);
    EXPECT_FALSE(pad_called(fp, "1").covered);
}

// Its lines meet 0.02 mm apart at the corners, where both ends count.
TEST(Footprint, CourtyardKeepsBothEndsOfLinesThatNearlyMeet)
{
    double reach = 0;
    for (const auto& c : fab_footprint("Microchip_RN4871").courtyard) reach = std::max(reach, c.x());
    EXPECT_NEAR(reach, 5.38, 1e-9);
}

// The holder's courtyard is an octagon with two tabs, drawn as loose lines.
TEST(Footprint, CourtyardFollowsItsLines)
{
    const auto fp = fab_footprint(coin_holder);
    const chitos::region court{{fp.courtyard}, {}};
    EXPECT_TRUE(chitos::contains(court, {12, 0}));
    EXPECT_FALSE(chitos::contains(court, {12, 6}));
    EXPECT_FALSE(chitos::contains(court, {10.5, 7.5}));
    EXPECT_LT(chitos::area({{fp.body}, {}}), chitos::area(court));
}

TEST(Footprint, ExposedPadIsCoveredAndLeadsPointOutwards)
{
    const auto fp = fab_footprint("SOIC-8_3.9x4.9mm_P1.27mm_EP2.41x3.3mm");
    EXPECT_TRUE(pad_called(fp, "9").covered);
    for (const char* lead : {"1", "4", "5", "8"}) {
        EXPECT_FALSE(pad_called(fp, lead).covered) << lead;
        EXPECT_NEAR(std::abs(pad_called(fp, lead).out.x()), 1, 1e-9) << lead;
        EXPECT_GT(pad_called(fp, lead).out.dot(pad_called(fp, lead).pos), 0) << lead;
    }
}

// The middle pin of a header has neighbours on both sides but the part does not cover it.
TEST(Footprint, MiddleHeaderPinIsReachable)
{
    const auto fp = fab_footprint("PinHeader_01x03_P2.54mm_Horizontal_SMD");
    for (const auto& pad : fp.pads) {
        EXPECT_FALSE(pad.covered) << pad.name;
        EXPECT_NEAR(pad.out.x(), -1, 1e-9) << pad.name;
    }
}

TEST(Footprint, RotatedPadsSwapTheirSides)
{
    const auto fp = chitos::parse_footprint("X", R"((footprint "X" (pad "1" smd rect (at 1 2 90) (size 3 1) (layers "F.Cu"))))");
    EXPECT_NEAR(pad_called(fp, "1").pos.y(), -2, 1e-12);
    EXPECT_NEAR(pad_called(fp, "1").size.x(), 1, 1e-9);
    EXPECT_NEAR(pad_called(fp, "1").size.y(), 3, 1e-9);
}

TEST(Footprint, PasteOpeningsAreNotPads)
{
    const auto fp = chitos::parse_footprint("X", R"((footprint "X"
        (pad "1" smd rect (at 0 0) (size 1 1) (layers "F.Cu" "F.Paste"))
        (pad "" smd rect (at 0 0) (size 1 1) (layers "F.Paste"))))");
    EXPECT_EQ(fp.pads.size(), 1u);
}

TEST(Footprint, EveryFabFootprintParses)
{
    for (const auto& [name, text] : chitos::testing::fab_library()) {
        const auto fp = chitos::parse_footprint(name, text);
        EXPECT_GE(fp.body.size(), 3u) << name;
        for (const auto& pad : fp.pads) {
            EXPECT_GT(pad.size.minCoeff(), 0) << name << " " << pad.name;
            EXPECT_NEAR(pad.out.norm(), pad.covered ? 0 : 1, 1e-9) << name << " " << pad.name;
        }
    }
}

TEST(Footprint, BadTextThrows)
{
    EXPECT_THROW((void)chitos::parse_footprint("X", ""), std::runtime_error);
    EXPECT_THROW((void)chitos::parse_footprint("X", "(footprint \"X\")"), std::runtime_error);
}

}  // namespace
