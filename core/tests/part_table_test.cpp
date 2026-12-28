#include <gtest/gtest.h>

#include <fstream>

#include "chitos/part_table.hpp"
#include "designs.hpp"

namespace {

const nlohmann::ordered_json& table()
{
    static const auto t = chitos::part_table(chitos::testing::fab_library(), {});
    return t;
}

TEST(PartTable, HasEveryFootprintOfTheLibrary)
{
    EXPECT_EQ(table().size(), chitos::testing::fab_library().size());
    const auto& led = table().at("LED_1206");
    EXPECT_EQ(led["pads"].size(), 2u);
    EXPECT_EQ(led["pads"][0]["side"], "top");
    EXPECT_EQ(led["courtyard"], nlohmann::ordered_json::parse("[-2.6,-1.1,2.6,1.1]"));
    EXPECT_EQ(led["body"], nlohmann::ordered_json::parse("[-2.35,-0.85,2.35,0.85]"));
    EXPECT_FALSE(led.contains("cell"));
    EXPECT_FALSE(led.contains("blocked"));
}

TEST(PartTable, OfTheAppIsUpToDate)
{
    std::ifstream file{CHITOS_FOOTPRINT_DIR "/../../../src/model/fab-parts.generated.json"};
    EXPECT_TRUE(nlohmann::ordered_json::parse(file) == table()) << "run `npm run parts`";
}

TEST(PartTable, SaysWhichPadsAreTooCloseForCables)
{
    EXPECT_EQ(table().at("SOT-23-5")["blocked"], "pads 3 and 2 are 0.95 mm apart, too close for 1.57 mm cables");
    EXPECT_FALSE(table().at("SOIC-8_3.9x4.9mm_P1.27mm").contains("blocked"));
    EXPECT_FALSE(table().at("Conn_USB_A_Plain").contains("blocked"));  // close pads of one name
}

TEST(PartTable, NotesAreOneLineWithoutAddresses)
{
    const auto note = [](const std::string& fields) { return chitos::part_note("Two_Words-3", "(footprint \"x\" " + fields + ")"); };
    EXPECT_EQ(note("(descr \"A  part,\nsmall (see https://a.b/c)\") (tags \"t\")"), "A part, small (see");
    EXPECT_EQ(note("(descr \"Chip, (http://a.b/c.pdf), generated\")"), "Chip, generated");
    EXPECT_EQ(note("(descr \"https://a.b/c\") (tags \"one two\")"), "one two");
    EXPECT_EQ(note(""), "Two Words-3");
}

}  // namespace
