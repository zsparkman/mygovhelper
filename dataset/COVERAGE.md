# State-layer coverage

This file is computed. To rebuild it, run `npm run check:coverage -- --write`. To check it against the dataset, run `npm run check:coverage`. Do not edit it by hand.

## How to read this file

- The contract lists 58 states and territories (`contract/jurisdictions.json`). The node packet asks for 56; this file covers all 58.
- A state version is one record for one task, in one state or territory, from one source. It holds names, links, phone numbers, addresses, fees, and dates as the source states them. It holds no copied paragraph.
- A gap means this dataset has no state-specific record for that task and place. A gap does not mean the state has no rule, no fee, or no office. For a gap, see the federal guidance and the state's official site.
- No record is written for a gap. A place with no source record has no line in `state_versions.jsonl`.

## Summary

| Measure | Count |
|---|---|
| Tasks in `tasks.jsonl` | 292 |
| State-varying tasks | 92 |
| State-varying tasks with at least one state version | 51 |
| State-varying tasks with a state version in all 58 jurisdictions | 27 |
| State-varying tasks with no state version | 41 |
| State versions in `state_versions.jsonl` | 3612 |
| State office records in `agencies.jsonl` | 766 |

## Which tasks vary by state

The list comes from the data, not from a hand-made list. A task is state-varying when its USA.gov page links to a state-level destination: its `state_routing[]` field in `tasks.jsonl` holds at least one link. The rules that fill `state_routing[]` are in `contract/mapping.json`. Each link leads to one of these:

- **A USA.gov state directory page.** The page lists one link per state or territory. Each listed link becomes a state version. The source ID is the directory's path, for example `state-motor-vehicle-services`.
- **A roster source.** `medicaid-state-contacts` gives one state version per state block on its page. `cdc-w2w` gives one per state page, for the tasks that `contract/mapping.json` maps a CDC event to: Birth to `birth-certificate`, Death to `death-certificate`, Marriage to `marriage-certificate`, Divorce to `divorce-decree`.
- **Neither.** The link text names a state, and the link leads to a page that is not on the source roster. The task is state-varying and has no state version from that link.

## Coverage by task

Each row shows which of the 58 jurisdictions have at least one state version for the task, and names every gap.

| Task | Sources | With a record | Jurisdictions with a record | Gaps |
|---|---|---|---|---|
| `elected-officials` | `state-governor`, `local-governments` | 58 of 58 | all 58 | none |
| `replace-vital-documents` | `state-motor-vehicle-services`, `medicaid-state-contacts` | 56 of 58 | AL, AK, AS, AZ, AR, CA, CO, CT, DE, DC, FL, GA, GU, HI, ID, IL, IN, IA, KS, KY, LA, ME, MD, MA, MI, MN, MS, MO, MT, NE, NV, NH, NJ, NM, NY, NC, ND, MP, OH, OK, OR, PA, PR, RI, SC, SD, TN, TX, VI, UT, VT, VA, WA, WV, WI, WY | FM, PW |
| `marriage-certificate` | `cdc-w2w` | 54 of 58 | AL, AK, AS, AZ, AR, CA, CO, CT, DE, DC, FL, GA, GU, HI, ID, IN, IA, KS, KY, LA, ME, MD, MA, MI, MN, MS, MO, MT, NE, NV, NH, NJ, NM, NY, NC, ND, MP, OH, OK, OR, PA, PR, SC, SD, TN, TX, VI, UT, VT, VA, WA, WV, WI, WY | FM, IL, PW, RI |
| `birth-certificate` | `cdc-w2w`, `state-motor-vehicle-services` | 56 of 58 | AL, AK, AS, AZ, AR, CA, CO, CT, DE, DC, FL, GA, GU, HI, ID, IL, IN, IA, KS, KY, LA, ME, MD, MA, MI, MN, MS, MO, MT, NE, NV, NH, NJ, NM, NY, NC, ND, MP, OH, OK, OR, PA, PR, RI, SC, SD, TN, TX, VI, UT, VT, VA, WA, WV, WI, WY | FM, PW |
| `divorce-decree` | `local-governments`, `cdc-w2w` | 56 of 58 | AL, AK, AS, AZ, AR, CA, CO, CT, DE, DC, FL, GA, GU, HI, ID, IL, IN, IA, KS, KY, LA, ME, MD, MA, MI, MN, MS, MO, MT, NE, NV, NH, NJ, NM, NY, NC, ND, MP, OH, OK, OR, PA, PR, RI, SC, SD, TN, TX, VI, UT, VT, VA, WA, WV, WI, WY | FM, PW |
| `child-support` | none on the roster | 0 of 58 | none | all 58 |
| `death-certificate` | `cdc-w2w` | 55 of 58 | AL, AK, AS, AZ, AR, CA, CO, CT, DE, DC, GA, GU, HI, ID, IL, IN, IA, KS, KY, LA, ME, MD, MA, MI, MN, MS, MO, MT, NE, NV, NH, NJ, NM, NY, NC, ND, MP, OH, OK, OR, PA, PR, RI, SC, SD, TN, TX, VI, UT, VT, VA, WA, WV, WI, WY | FM, FL, PW |
| `report-a-death` | `state-motor-vehicle-services`, `state-social-services`, `state-election-office` | 58 of 58 | all 58 | none |
| `government-loan` | `state-governments` | 58 of 58 | all 58 | none |
| `name-change` | `local-governments`, `state-motor-vehicle-services`, `state-social-services` | 56 of 58 | AL, AK, AS, AZ, AR, CA, CO, CT, DE, DC, FL, GA, GU, HI, ID, IL, IN, IA, KS, KY, LA, ME, MD, MA, MI, MN, MS, MO, MT, NE, NV, NH, NJ, NM, NY, NC, ND, MP, OH, OK, OR, PA, PR, RI, SC, SD, TN, TX, VI, UT, VT, VA, WA, WV, WI, WY | FM, PW |
| `food-assistance` | none on the roster | 0 of 58 | none | all 58 |
| `health-insurance-marketplace` | none on the roster | 0 of 58 | none | all 58 |
| `medicaid-chip-insurance` | `medicaid-state-contacts` | 56 of 58 | AL, AK, AS, AZ, AR, CA, CO, CT, DE, DC, FL, GA, GU, HI, ID, IL, IN, IA, KS, KY, LA, ME, MD, MA, MI, MN, MS, MO, MT, NE, NV, NH, NJ, NM, NY, NC, ND, MP, OH, OK, OR, PA, PR, RI, SC, SD, TN, TX, VI, UT, VT, VA, WA, WV, WI, WY | FM, PW |
| `help-with-medical-bills` | `state-social-services` | 56 of 58 | AL, AK, AS, AZ, AR, CA, CO, CT, DE, DC, FL, GA, GU, HI, ID, IL, IN, IA, KS, KY, LA, ME, MD, MA, MI, MN, MS, MO, MT, NE, NV, NH, NJ, NM, NY, NC, ND, MP, OH, OK, OR, PA, PR, RI, SC, SD, TN, TX, VI, UT, VT, VA, WA, WV, WI, WY | FM, PW |
| `senior-food-programs` | none on the roster | 0 of 58 | none | all 58 |
| `emergency-food-assistance` | none on the roster | 0 of 58 | none | all 58 |
| `help-with-energy-bills` | none on the roster | 0 of 58 | none | all 58 |
| `report-incorrect-benefit-payments` | none on the roster | 0 of 58 | none | all 58 |
| `unemployment-scams` | none on the roster | 0 of 58 | none | all 58 |
| `covid-tests-vaccinations` | `state-health` | 56 of 58 | AL, AK, AZ, AR, CA, CO, CT, DE, DC, FL, GA, GU, HI, ID, IL, IN, IA, KS, KY, LA, ME, MD, MA, MI, MN, MS, MO, MT, NE, NV, NH, NJ, NM, NY, NC, ND, MP, OH, OK, OR, PA, PR, PW, RI, SC, SD, TN, TX, VI, UT, VT, VA, WA, WV, WI, WY | AS, FM |
| `indian-tribes-alaska-native` | none on the roster | 0 of 58 | none | all 58 |
| `native-american-housing-help` | none on the roster | 0 of 58 | none | all 58 |
| `disaster-housing-shelter` | none on the roster | 0 of 58 | none | all 58 |
| `disaster-assistance` | `state-social-services` | 56 of 58 | AL, AK, AS, AZ, AR, CA, CO, CT, DE, DC, FL, GA, GU, HI, ID, IL, IN, IA, KS, KY, LA, ME, MD, MA, MI, MN, MS, MO, MT, NE, NV, NH, NJ, NM, NY, NC, ND, MP, OH, OK, OR, PA, PR, RI, SC, SD, TN, TX, VI, UT, VT, VA, WA, WV, WI, WY | FM, PW |
| `disaster-food-help` | none on the roster | 0 of 58 | none | all 58 |
| `disaster-unemployment` | none on the roster | 0 of 58 | none | all 58 |
| `disaster-help-with-bills` | none on the roster | 0 of 58 | none | all 58 |
| `change-address` | `state-motor-vehicle-services`, `state-election-office` | 58 of 58 | all 58 | none |
| `government-home-loans` | none on the roster | 0 of 58 | none | all 58 |
| `home-repair-programs` | `local-governments`, `state-governments` | 58 of 58 | all 58 | none |
| `weatherization-energy-programs` | none on the roster | 0 of 58 | none | all 58 |
| `avoid-eviction` | none on the roster | 0 of 58 | none | all 58 |
| `emergency-pay-rent` | none on the roster | 0 of 58 | none | all 58 |
| `write-in-candidates` | `state-election-office` | 58 of 58 | all 58 | none |
| `who-you-can-vote-for` | `state-election-office` | 58 of 58 | all 58 | none |
| `election-results` | `state-election-office` | 58 of 58 | all 58 | none |
| `absentee-voting` | `state-election-office` | 58 of 58 | all 58 | none |
| `voting-political-party` | `state-election-office` | 58 of 58 | all 58 | none |
| `who-can-vote` | `state-election-office` | 58 of 58 | all 58 | none |
| `early-voting` | `state-election-office` | 58 of 58 | all 58 | none |
| `voter-id` | `state-election-office` | 58 of 58 | all 58 | none |
| `find-polling-place` | `state-election-office` | 58 of 58 | all 58 | none |
| `voter-fraud` | `state-election-office` | 58 of 58 | all 58 | none |
| `voter-accessibility-laws` | `state-election-office` | 58 of 58 | all 58 | none |
| `state-local-elections` | `state-election-office` | 58 of 58 | all 58 | none |
| `midterm-elections` | none on the roster | 0 of 58 | none | all 58 |
| `primaries-caucuses` | `state-election-office` | 58 of 58 | all 58 | none |
| `electoral-college` | none on the roster | 0 of 58 | none | all 58 |
| `voter-registration-card` | `state-election-office` | 58 of 58 | all 58 | none |
| `register-to-vote` | `state-motor-vehicle-services`, `state-election-office` | 58 of 58 | all 58 | none |
| `change-voter-registration` | `state-election-office` | 58 of 58 | all 58 | none |
| `voter-registration-deadlines` | `state-election-office` | 58 of 58 | all 58 | none |
| `unemployment-benefits` | none on the roster | 0 of 58 | none | all 58 |
| `family-leave-act` | none on the roster | 0 of 58 | none | all 58 |
| `minimum-wage` | none on the roster | 0 of 58 | none | all 58 |
| `termination-for-employers` | none on the roster | 0 of 58 | none | all 58 |
| `wrongful-termination` | none on the roster | 0 of 58 | none | all 58 |
| `workers-compensation` | none on the roster | 0 of 58 | none | all 58 |
| `report-safety-violations` | none on the roster | 0 of 58 | none | all 58 |
| `workplace-laws` | none on the roster | 0 of 58 | none | all 58 |
| `job-help` | `state-governments` | 58 of 58 | all 58 | none |
| `job-training` | none on the roster | 0 of 58 | none | all 58 |
| `disability-caregiver` | `medicaid-state-contacts` | 56 of 58 | AL, AK, AS, AZ, AR, CA, CO, CT, DE, DC, FL, GA, GU, HI, ID, IL, IN, IA, KS, KY, LA, ME, MD, MA, MI, MN, MS, MO, MT, NE, NV, NH, NJ, NM, NY, NC, ND, MP, OH, OK, OR, PA, PR, RI, SC, SD, TN, TX, VI, UT, VT, VA, WA, WV, WI, WY | FM, PW |
| `disability-rights` | `state-social-services` | 56 of 58 | AL, AK, AS, AZ, AR, CA, CO, CT, DE, DC, FL, GA, GU, HI, ID, IL, IN, IA, KS, KY, LA, ME, MD, MA, MI, MN, MS, MO, MT, NE, NV, NH, NJ, NM, NY, NC, ND, MP, OH, OK, OR, PA, PR, RI, SC, SD, TN, TX, VI, UT, VT, VA, WA, WV, WI, WY | FM, PW |
| `citizenship-no-birth-certificate` | none on the roster | 0 of 58 | none | all 58 |
| `non-citizen-driving` | `state-motor-vehicle-services` | 54 of 58 | AL, AK, AZ, AR, CA, CO, CT, DE, DC, FL, GA, GU, HI, ID, IL, IN, IA, KS, KY, LA, ME, MD, MA, MI, MN, MS, MO, MT, NE, NV, NH, NJ, NM, NY, NC, ND, OH, OK, OR, PA, PR, RI, SC, SD, TN, TX, VI, UT, VT, VA, WA, WV, WI, WY | AS, FM, MP, PW |
| `real-id` | `state-motor-vehicle-services` | 54 of 58 | AL, AK, AZ, AR, CA, CO, CT, DE, DC, FL, GA, GU, HI, ID, IL, IN, IA, KS, KY, LA, ME, MD, MA, MI, MN, MS, MO, MT, NE, NV, NH, NJ, NM, NY, NC, ND, OH, OK, OR, PA, PR, RI, SC, SD, TN, TX, VI, UT, VT, VA, WA, WV, WI, WY | AS, FM, MP, PW |
| `complaint-about-prison` | `state-corrections`, `state-governor` | 58 of 58 | all 58 | none |
| `prisoner-records` | `state-corrections` | 53 of 58 | AL, AK, AZ, AR, CA, CO, CT, DE, DC, FL, GA, GU, HI, ID, IL, IN, IA, KS, KY, LA, ME, MD, MA, MI, MN, MS, MO, MT, NE, NV, NH, NJ, NM, NY, NC, ND, OH, OK, OR, PA, PR, RI, SC, SD, TN, TX, UT, VT, VA, WA, WV, WI, WY | AS, FM, MP, PW, VI |
| `visit-prisoner-send-money` | `state-corrections` | 53 of 58 | AL, AK, AZ, AR, CA, CO, CT, DE, DC, FL, GA, GU, HI, ID, IL, IN, IA, KS, KY, LA, ME, MD, MA, MI, MN, MS, MO, MT, NE, NV, NH, NJ, NM, NY, NC, ND, OH, OK, OR, PA, PR, RI, SC, SD, TN, TX, UT, VT, VA, WA, WV, WI, WY | AS, FM, MP, PW, VI |
| `impeachment` | none on the roster | 0 of 58 | none | all 58 |
| `government-copyright` | `state-governments`, `local-governments` | 58 of 58 | all 58 | none |
| `check-tax-withholding` | none on the roster | 0 of 58 | none | all 58 |
| `tax-return-transcripts` | none on the roster | 0 of 58 | none | all 58 |
| `state-taxes` | `local-governments` | 50 of 58 | AL, AK, AZ, AR, CA, CO, CT, DE, DC, FL, GA, HI, ID, IL, IN, IA, KS, KY, LA, ME, MD, MA, MI, MN, MS, MO, MT, NE, NV, NH, NJ, NY, NC, ND, OH, OK, OR, PA, RI, SC, SD, TN, TX, UT, VT, VA, WA, WV, WI, WY | AS, FM, GU, NM, MP, PR, PW, VI |
| `federal-tax-forms` | none on the roster | 0 of 58 | none | all 58 |
| `check-tax-status` | none on the roster | 0 of 58 | none | all 58 |
| `unclaimed-tax-refunds` | none on the roster | 0 of 58 | none | all 58 |
| `government-agency-complaints` | `state-governments` | 58 of 58 | all 58 | none |
| `online-purchase-complaints` | `state-consumer` | 55 of 58 | AL, AK, AS, AZ, AR, CA, CO, CT, DE, DC, FL, GA, HI, ID, IL, IN, IA, KS, KY, LA, ME, MD, MA, MI, MN, MS, MO, MT, NE, NV, NH, NJ, NM, NY, NC, ND, MP, OH, OK, OR, PA, PR, RI, SC, SD, TN, TX, VI, UT, VT, VA, WA, WV, WI, WY | FM, GU, PW |
| `company-product-service-complaints` | `state-consumer` | 55 of 58 | AL, AK, AS, AZ, AR, CA, CO, CT, DE, DC, FL, GA, HI, ID, IL, IN, IA, KS, KY, LA, ME, MD, MA, MI, MN, MS, MO, MT, NE, NV, NH, NJ, NM, NY, NC, ND, MP, OH, OK, OR, PA, PR, RI, SC, SD, TN, TX, VI, UT, VT, VA, WA, WV, WI, WY | FM, GU, PW |
| `car-complaints` | `state-consumer`, `state-attorney-general` | 55 of 58 | AL, AK, AS, AZ, AR, CA, CO, CT, DE, DC, FL, GA, HI, ID, IL, IN, IA, KS, KY, LA, ME, MD, MA, MI, MN, MS, MO, MT, NE, NV, NH, NJ, NM, NY, NC, ND, MP, OH, OK, OR, PA, PR, RI, SC, SD, TN, TX, VI, UT, VT, VA, WA, WV, WI, WY | FM, GU, PW |
| `phone-company-complaints` | `state-consumer` | 55 of 58 | AL, AK, AS, AZ, AR, CA, CO, CT, DE, DC, FL, GA, HI, ID, IL, IN, IA, KS, KY, LA, ME, MD, MA, MI, MN, MS, MO, MT, NE, NV, NH, NJ, NM, NY, NC, ND, MP, OH, OK, OR, PA, PR, RI, SC, SD, TN, TX, VI, UT, VT, VA, WA, WV, WI, WY | FM, GU, PW |
| `tv-complaints` | `local-governments` | 50 of 58 | AL, AK, AZ, AR, CA, CO, CT, DE, DC, FL, GA, HI, ID, IL, IN, IA, KS, KY, LA, ME, MD, MA, MI, MN, MS, MO, MT, NE, NV, NH, NJ, NY, NC, ND, OH, OK, OR, PA, RI, SC, SD, TN, TX, UT, VT, VA, WA, WV, WI, WY | AS, FM, GU, NM, MP, PR, PW, VI |
| `mortgage-company-complaints` | `state-consumer` | 55 of 58 | AL, AK, AS, AZ, AR, CA, CO, CT, DE, DC, FL, GA, HI, ID, IL, IN, IA, KS, KY, LA, ME, MD, MA, MI, MN, MS, MO, MT, NE, NV, NH, NJ, NM, NY, NC, ND, MP, OH, OK, OR, PA, PR, RI, SC, SD, TN, TX, VI, UT, VT, VA, WA, WV, WI, WY | FM, GU, PW |
| `bank-credit-complaints` | none on the roster | 0 of 58 | none | all 58 |
| `travel-complaints` | `state-consumer` | 55 of 58 | AL, AK, AS, AZ, AR, CA, CO, CT, DE, DC, FL, GA, HI, ID, IL, IN, IA, KS, KY, LA, ME, MD, MA, MI, MN, MS, MO, MT, NE, NV, NH, NJ, NM, NY, NC, ND, MP, OH, OK, OR, PA, PR, RI, SC, SD, TN, TX, VI, UT, VT, VA, WA, WV, WI, WY | FM, GU, PW |
| `when-to-vote` | none on the roster | 0 of 58 | none | all 58 |
| `child-care-head-start` | none on the roster | 0 of 58 | none | all 58 |
| `courts` | none on the roster | 0 of 58 | none | all 58 |
| `special-education` | none on the roster | 0 of 58 | none | all 58 |
| `citizen-science` | `state-governments` | 58 of 58 | all 58 | none |

## Coverage by task and source

A task can have more than one source. Each source is recorded on its own and never merged (disposition 10).

| Task | Source | Records | Gaps for this source |
|---|---|---|---|
| `elected-officials` | `state-governor` | 58 | none |
| `elected-officials` | `local-governments` | 50 | AS, FM, GU, NM, MP, PR, PW, VI |
| `replace-vital-documents` | `state-motor-vehicle-services` | 54 | AS, FM, MP, PW |
| `replace-vital-documents` | `medicaid-state-contacts` | 56 | FM, PW |
| `marriage-certificate` | `cdc-w2w` | 54 | FM, IL, PW, RI |
| `birth-certificate` | `cdc-w2w` | 56 | FM, PW |
| `birth-certificate` | `state-motor-vehicle-services` | 54 | AS, FM, MP, PW |
| `divorce-decree` | `local-governments` | 50 | AS, FM, GU, NM, MP, PR, PW, VI |
| `divorce-decree` | `cdc-w2w` | 51 | CT, FM, FL, HI, IL, IA, PW |
| `death-certificate` | `cdc-w2w` | 55 | FM, FL, PW |
| `report-a-death` | `state-motor-vehicle-services` | 54 | AS, FM, MP, PW |
| `report-a-death` | `state-social-services` | 56 | FM, PW |
| `report-a-death` | `state-election-office` | 58 | none |
| `government-loan` | `state-governments` | 58 | none |
| `name-change` | `local-governments` | 50 | AS, FM, GU, NM, MP, PR, PW, VI |
| `name-change` | `state-motor-vehicle-services` | 54 | AS, FM, MP, PW |
| `name-change` | `state-social-services` | 56 | FM, PW |
| `medicaid-chip-insurance` | `medicaid-state-contacts` | 56 | FM, PW |
| `help-with-medical-bills` | `state-social-services` | 56 | FM, PW |
| `covid-tests-vaccinations` | `state-health` | 56 | AS, FM |
| `disaster-assistance` | `state-social-services` | 56 | FM, PW |
| `change-address` | `state-motor-vehicle-services` | 54 | AS, FM, MP, PW |
| `change-address` | `state-election-office` | 58 | none |
| `home-repair-programs` | `local-governments` | 50 | AS, FM, GU, NM, MP, PR, PW, VI |
| `home-repair-programs` | `state-governments` | 58 | none |
| `write-in-candidates` | `state-election-office` | 58 | none |
| `who-you-can-vote-for` | `state-election-office` | 58 | none |
| `election-results` | `state-election-office` | 58 | none |
| `absentee-voting` | `state-election-office` | 58 | none |
| `voting-political-party` | `state-election-office` | 58 | none |
| `who-can-vote` | `state-election-office` | 58 | none |
| `early-voting` | `state-election-office` | 58 | none |
| `voter-id` | `state-election-office` | 58 | none |
| `find-polling-place` | `state-election-office` | 58 | none |
| `voter-fraud` | `state-election-office` | 58 | none |
| `voter-accessibility-laws` | `state-election-office` | 58 | none |
| `state-local-elections` | `state-election-office` | 58 | none |
| `primaries-caucuses` | `state-election-office` | 58 | none |
| `voter-registration-card` | `state-election-office` | 58 | none |
| `register-to-vote` | `state-motor-vehicle-services` | 54 | AS, FM, MP, PW |
| `register-to-vote` | `state-election-office` | 58 | none |
| `change-voter-registration` | `state-election-office` | 58 | none |
| `voter-registration-deadlines` | `state-election-office` | 58 | none |
| `job-help` | `state-governments` | 58 | none |
| `disability-caregiver` | `medicaid-state-contacts` | 56 | FM, PW |
| `disability-rights` | `state-social-services` | 56 | FM, PW |
| `non-citizen-driving` | `state-motor-vehicle-services` | 54 | AS, FM, MP, PW |
| `real-id` | `state-motor-vehicle-services` | 54 | AS, FM, MP, PW |
| `complaint-about-prison` | `state-corrections` | 53 | AS, FM, MP, PW, VI |
| `complaint-about-prison` | `state-governor` | 58 | none |
| `prisoner-records` | `state-corrections` | 53 | AS, FM, MP, PW, VI |
| `visit-prisoner-send-money` | `state-corrections` | 53 | AS, FM, MP, PW, VI |
| `government-copyright` | `state-governments` | 58 | none |
| `government-copyright` | `local-governments` | 50 | AS, FM, GU, NM, MP, PR, PW, VI |
| `state-taxes` | `local-governments` | 50 | AS, FM, GU, NM, MP, PR, PW, VI |
| `government-agency-complaints` | `state-governments` | 58 | none |
| `online-purchase-complaints` | `state-consumer` | 55 | FM, GU, PW |
| `company-product-service-complaints` | `state-consumer` | 55 | FM, GU, PW |
| `car-complaints` | `state-consumer` | 55 | FM, GU, PW |
| `car-complaints` | `state-attorney-general` | 55 | FM, GU, PW |
| `phone-company-complaints` | `state-consumer` | 55 | FM, GU, PW |
| `tv-complaints` | `local-governments` | 50 | AS, FM, GU, NM, MP, PR, PW, VI |
| `mortgage-company-complaints` | `state-consumer` | 55 | FM, GU, PW |
| `travel-complaints` | `state-consumer` | 55 | FM, GU, PW |
| `citizen-science` | `state-governments` | 58 | none |

## Source pages and blocks that gave no record

| Source | Page or block | Why it gave no record |
|---|---|---|
| `usa-gov` | https://www.usa.gov/state-emergency-management | no state-layer record: no task page links to this directory |
| `usa-gov` | https://www.usa.gov/states/republic-of-the-marshall-islands | no state-layer record: the state-governments directory gives this page no jurisdiction from contract/jurisdictions.json (page title "Republic of the Marshall Islands") |
| `usa-gov` | https://www.usa.gov/states/federated-states-of-micronesia (governor address, field street-3) | state-layer: the contract's address has no field for a third street line; the governor record holds the other lines, and this line is not stored |
| `usa-gov` | https://www.usa.gov/states/pennsylvania (governor address, field street-3) | state-layer: the contract's address has no field for a third street line; the governor record holds the other lines, and this line is not stored |
| `usa-gov` | https://www.usa.gov/states/hawaii (governor address, field street-3) | state-layer: the contract's address has no field for a third street line; the governor record holds the other lines, and this line is not stored |
| `cdc-w2w` | https://www.cdc.gov/nchs/w2w/canal_zone.htm | no state-layer record: the index names this page "Canal Zone", which is not a name in contract/jurisdictions.json |
| `cdc-w2w` | https://www.cdc.gov/nchs/w2w/foreign.htm | no state-layer record: the index names this page "Foreign or high-seas events", which is not a name in contract/jurisdictions.json |
| `cdc-w2w` | https://www.cdc.gov/nchs/w2w/new_york_city.htm | no state-layer record: the index names this page "New York City", which is not a name in contract/jurisdictions.json |
| `state-governments` | https://www.usa.gov/state-governments (Republic of the Marshall Islands (MH)) | no state-layer record: the entry's code is not in contract/jurisdictions.json |
| `state-governor` | https://www.usa.gov/state-governor (Republic of the Marshall Islands (MH)) | no state-layer record: the entry's code is not in contract/jurisdictions.json |

## State offices

State offices are `agency` records of kind `state_office` in `agencies.jsonl`, read from the USA.gov `/states/` pages. Each row counts the office records for one jurisdiction.

| Jurisdiction | Code | Office records |
|---|---|---|
| Alabama | AL | 14 |
| Alaska | AK | 14 |
| American Samoa | AS | 7 |
| Arizona | AZ | 13 |
| Arkansas | AR | 13 |
| California | CA | 14 |
| Colorado | CO | 14 |
| Connecticut | CT | 13 |
| Delaware | DE | 14 |
| District of Columbia | DC | 12 |
| Federated States of Micronesia | FM | 4 |
| Florida | FL | 13 |
| Georgia | GA | 14 |
| Guam | GU | 10 |
| Hawaii | HI | 14 |
| Idaho | ID | 14 |
| Illinois | IL | 14 |
| Indiana | IN | 14 |
| Iowa | IA | 14 |
| Kansas | KS | 14 |
| Kentucky | KY | 14 |
| Louisiana | LA | 14 |
| Maine | ME | 14 |
| Maryland | MD | 14 |
| Massachusetts | MA | 14 |
| Michigan | MI | 14 |
| Minnesota | MN | 14 |
| Mississippi | MS | 14 |
| Missouri | MO | 14 |
| Montana | MT | 14 |
| Nebraska | NE | 14 |
| Nevada | NV | 14 |
| New Hampshire | NH | 14 |
| New Jersey | NJ | 14 |
| New Mexico | NM | 13 |
| New York | NY | 14 |
| North Carolina | NC | 14 |
| North Dakota | ND | 14 |
| Northern Mariana Islands | MP | 9 |
| Ohio | OH | 14 |
| Oklahoma | OK | 14 |
| Oregon | OR | 14 |
| Pennsylvania | PA | 14 |
| Puerto Rico | PR | 12 |
| Republic of Palau | PW | 5 |
| Rhode Island | RI | 14 |
| South Carolina | SC | 14 |
| South Dakota | SD | 14 |
| Tennessee | TN | 14 |
| Texas | TX | 14 |
| U.S. Virgin Islands | VI | 12 |
| Utah | UT | 14 |
| Vermont | VT | 14 |
| Virginia | VA | 14 |
| Washington | WA | 14 |
| West Virginia | WV | 14 |
| Wisconsin | WI | 14 |
| Wyoming | WY | 14 |

Jurisdictions with no state office record: none.

## Evidence for each state-varying task

Each row is one link on the task's USA.gov page, as stored in the task's `state_routing[]`.

| Task | Link text | Link | What the link gives the state layer |
|---|---|---|---|
| `elected-officials` | Get in touch with state or territorial governors. | https://www.usa.gov/state-governor | source `state-governor`: USA.gov state directory page |
| `elected-officials` | Get contact information for city, county, and town officials. | https://www.usa.gov/local-governments | source `local-governments`: USA.gov state directory page |
| `replace-vital-documents` | state motor vehicle agency | https://www.usa.gov/state-motor-vehicle-services | source `state-motor-vehicle-services`: USA.gov state directory page |
| `replace-vital-documents` | Contact your birth state or territory's vital records office | https://www.cdc.gov/nchs/w2w/index.htm | no source: roster source, but contract/mapping.json maps no CDC event to this task |
| `replace-vital-documents` | Contact your state Medicaid office | https://www.medicaid.gov/about-us/where-can-people-get-help-medicaid-chip | source `medicaid-state-contacts`: roster source |
| `marriage-certificate` | contact the vital records office in the state | https://www.cdc.gov/nchs/w2w/index.htm | source `cdc-w2w`: roster source |
| `marriage-certificate` | Contact the vital records office in the state | https://www.cdc.gov/nchs/w2w/index.htm | source `cdc-w2w`: roster source |
| `birth-certificate` | Contact your birth state or territory’s vital records office | https://www.cdc.gov/nchs/w2w/index.htm | source `cdc-w2w`: roster source |
| `birth-certificate` | birth state’s vital records office | https://www.cdc.gov/nchs/w2w/index.htm | source `cdc-w2w`: roster source |
| `birth-certificate` | replace your driver's license | https://www.usa.gov/state-motor-vehicle-services | source `state-motor-vehicle-services`: USA.gov state directory page |
| `divorce-decree` | Contact the clerk of the county or city | https://www.usa.gov/local-governments | source `local-governments`: USA.gov state directory page |
| `divorce-decree` | Contact the state vital records office | https://www.cdc.gov/nchs/w2w/index.htm | source `cdc-w2w`: roster source |
| `child-support` | Find your state or tribal child support agency | https://acf.gov/ocse/data/map/state-and-tribal-child-support-agency-contacts | no source: link text names a state; the link leads to no source on the roster |
| `child-support` | Find your state or tribal child support agency | https://acf.gov/ocse/data/map/state-and-tribal-child-support-agency-contacts | no source: link text names a state; the link leads to no source on the roster |
| `child-support` | Find your state or tribal child support agency | https://acf.gov/ocse/data/map/state-and-tribal-child-support-agency-contacts | no source: link text names a state; the link leads to no source on the roster |
| `death-certificate` | Contact the vital records office | https://www.cdc.gov/nchs/w2w/index.htm | source `cdc-w2w`: roster source |
| `death-certificate` | Check with your state’s vital records office | https://www.cdc.gov/nchs/w2w/index.htm | source `cdc-w2w`: roster source |
| `report-a-death` | state motor vehicles office | https://www.usa.gov/state-motor-vehicle-services | source `state-motor-vehicle-services`: USA.gov state directory page |
| `report-a-death` | state social services office | https://www.usa.gov/state-social-services | source `state-social-services`: USA.gov state directory page |
| `report-a-death` | local election office | https://www.usa.gov/state-election-office | source `state-election-office`: USA.gov state directory page |
| `government-loan` | Contact your state or territory | https://www.usa.gov/state-governments | source `state-governments`: USA.gov state directory page |
| `name-change` | Contact the local government | https://www.usa.gov/local-governments | source `local-governments`: USA.gov state directory page |
| `name-change` | Contact your local government | https://www.usa.gov/local-governments | source `local-governments`: USA.gov state directory page |
| `name-change` | Find your local government website | https://www.usa.gov/local-governments | source `local-governments`: USA.gov state directory page |
| `name-change` | Contact your state motor vehicle office. | https://www.usa.gov/state-motor-vehicle-services | source `state-motor-vehicle-services`: USA.gov state directory page |
| `name-change` | Contact your state's social services office | https://www.usa.gov/state-social-services | source `state-social-services`: USA.gov state directory page |
| `name-change` | Notify your state taxing authority. | https://www.irs.gov/businesses/small-businesses-self-employed/state-government-websites | no source: link text names a state; the link leads to no source on the roster |
| `food-assistance` | Find your state WIC agency | https://www.fns.usda.gov/wic/locator | no source: link text names a state; the link leads to no source on the roster |
| `food-assistance` | find your state WIC agency | https://www.fns.usda.gov/wic/locator | no source: link text names a state; the link leads to no source on the roster |
| `health-insurance-marketplace` | go to Healthcare.gov to find your state Health Insurance Marketplace | https://www.healthcare.gov/get-coverage/ | no source: link text names a state; the link leads to no source on the roster |
| `medicaid-chip-insurance` | Find and check with your state’s Medicaid agency | https://www.medicaid.gov/about-us/where-can-people-get-help-medicaid-chip | source `medicaid-state-contacts`: roster source |
| `medicaid-chip-insurance` | Find and check with your state's Medicaid agency | https://www.medicaid.gov/about-us/where-can-people-get-help-medicaid-chip | source `medicaid-state-contacts`: roster source |
| `medicaid-chip-insurance` | Find and check with your state's Medicaid agency | https://www.medicaid.gov/about-us/where-can-people-get-help-medicaid-chip | source `medicaid-state-contacts`: roster source |
| `medicaid-chip-insurance` | Find a CHIP program by state. | https://www.medicaid.gov/about-us/where-can-people-get-help-medicaid-chip | source `medicaid-state-contacts`: roster source |
| `medicaid-chip-insurance` | find and check with your state's Medicaid agency | https://www.medicaid.gov/about-us/where-can-people-get-help-medicaid-chip | source `medicaid-state-contacts`: roster source |
| `help-with-medical-bills` | State social services agencies | https://www.usa.gov/state-social-services | source `state-social-services`: USA.gov state directory page |
| `senior-food-programs` | Use these search filters to find and contact your state SFMNP and CSFP programs. | https://www.fns.usda.gov/fns-contacts | no source: link text names a state; the link leads to no source on the roster |
| `emergency-food-assistance` | your state agency | https://www.fns.usda.gov/tefap/program-contacts | no source: link text names a state; the link leads to no source on the roster |
| `help-with-energy-bills` | Find out your state’s policy and who to contact if your power gets disconnected. | https://liheapch.acf.hhs.gov/Disconnect/disconnect.htm | no source: link text names a state; the link leads to no source on the roster |
| `report-incorrect-benefit-payments` | find and contact your state's SNAP office | https://www.fns.usda.gov/snap/state-directory | no source: link text names a state; the link leads to no source on the roster |
| `report-incorrect-benefit-payments` | finding and contacting your state or tribal TANF office | https://www.acf.hhs.gov/ofa/map/about/help-families | no source: link text names a state; the link leads to no source on the roster |
| `unemployment-scams` | your state's official unemployment benefits agency | https://www.careeronestop.org/LocalHelp/UnemploymentBenefits/Find-Unemployment-Benefits.aspx | no source: link text names a state; the link leads to no source on the roster |
| `covid-tests-vaccinations` | search your state health department | https://www.usa.gov/state-health | source `state-health`: USA.gov state directory page |
| `indian-tribes-alaska-native` | Search for tribal leaders and federally recognized tribes by state. | https://www.bia.gov/service/tribal-leaders-directory | no source: link text names a state; the link leads to no source on the roster |
| `native-american-housing-help` | Find your state housing counseling agency | https://answers.hud.gov/housingcounseling/s/?language=en_US | no source: link text names a state; the link leads to no source on the roster |
| `disaster-housing-shelter` | Contact the LIHEAP office that serves your state. | https://acf.gov/ocs/data/map/liheap-map-state-and-territory-contact-listing | no source: link text names a state; the link leads to no source on the roster |
| `disaster-assistance` | Contact your state’s social service agency | https://www.usa.gov/state-social-services | source `state-social-services`: USA.gov state directory page |
| `disaster-food-help` | Find the SNAP office in your state | https://www.fns.usda.gov/snap/state-directory | no source: link text names a state; the link leads to no source on the roster |
| `disaster-unemployment` | Find your state unemployment office | https://www.careeronestop.org/LocalHelp/UnemploymentBenefits/unemployment-benefits.aspx | no source: link text names a state; the link leads to no source on the roster |
| `disaster-help-with-bills` | Contact the LIHEAP office that serves your state. | https://acf.gov/ocs/data/map/liheap-map-state-and-territory-contact-listing | no source: link text names a state; the link leads to no source on the roster |
| `change-address` | Drivers license and vehicle registration | https://www.usa.gov/state-motor-vehicle-services | source `state-motor-vehicle-services`: USA.gov state directory page |
| `change-address` | Voter registration | https://www.usa.gov/state-election-office | source `state-election-office`: USA.gov state directory page |
| `government-home-loans` | Find and contact your state housing finance agency (HFA) | https://www.ncsha.org/housing-help/ | no source: link text names a state; the link leads to no source on the roster |
| `home-repair-programs` | Find your local government website | https://www.usa.gov/local-governments | source `local-governments`: USA.gov state directory page |
| `home-repair-programs` | your state website | https://www.usa.gov/state-governments | source `state-governments`: USA.gov state directory page |
| `weatherization-energy-programs` | Learn if you qualify for WAP and find your state WAP office to apply. | https://www.energy.gov/scep/wap/how-apply-weatherization-assistance | no source: link text names a state; the link leads to no source on the roster |
| `weatherization-energy-programs` | Contact your state energy office | https://www.naseo.org/members-states | no source: link text names a state; the link leads to no source on the roster |
| `avoid-eviction` | contact the National Disability Rights Network in your state or territory | https://www.ndrn.org/about/ndrn-member-agencies/ | no source: link text names a state; the link leads to no source on the roster |
| `emergency-pay-rent` | Search for state and local emergency rental assistance programs | https://www.211.org/get-help/housing-expenses | no source: link text names a state; the link leads to no source on the roster |
| `emergency-pay-rent` | contact the National Disability Rights Network in your state or territory | https://www.ndrn.org/about/ndrn-member-agencies/ | no source: link text names a state; the link leads to no source on the roster |
| `write-in-candidates` | contact your state or local election office | https://www.usa.gov/state-election-office | source `state-election-office`: USA.gov state directory page |
| `who-you-can-vote-for` | download one from its election site | https://www.usa.gov/state-election-office | source `state-election-office`: USA.gov state directory page |
| `election-results` | Explore your state or local election office | https://www.usa.gov/state-election-office | source `state-election-office`: USA.gov state directory page |
| `absentee-voting` | Learn if your state offers permanent absentee voting. | https://www.ncsl.org/elections-and-campaigns/table-3-states-with-permanent-absentee-voting-lists | no source: link text names a state; the link leads to no source on the roster |
| `absentee-voting` | See your state’s voting deadlines. | https://www.usvotefoundation.org/state-election-dates-and-deadlines | no source: link text names a state; the link leads to no source on the roster |
| `absentee-voting` | Contact your state or local election office | https://www.usa.gov/state-election-office | source `state-election-office`: USA.gov state directory page |
| `absentee-voting` | Contact your state or local election office | https://www.usa.gov/state-election-office | source `state-election-office`: USA.gov state directory page |
| `absentee-voting` | contact your state or local election office | https://www.usa.gov/state-election-office | source `state-election-office`: USA.gov state directory page |
| `voting-political-party` | Check which kind of primary elections your state has | https://www.ncsl.org/elections-and-campaigns/state-primary-election-types | no source: link text names a state; the link leads to no source on the roster |
| `voting-political-party` | Contact your state or local election office | https://www.usa.gov/state-election-office | source `state-election-office`: USA.gov state directory page |
| `who-can-vote` | Contact your state or local election office | https://www.usa.gov/state-election-office | source `state-election-office`: USA.gov state directory page |
| `early-voting` | Use this map to see if your state allows early voting in person. | https://www.ncsl.org/elections-and-campaigns/early-in-person-voting | no source: link text names a state; the link leads to no source on the roster |
| `early-voting` | Contact your state or local election office | https://www.usa.gov/state-election-office | source `state-election-office`: USA.gov state directory page |
| `voter-id` | Find out what ID your state requires | https://www.ncsl.org/elections-and-campaigns/voter-id#toggleContent-15991 | no source: link text names a state; the link leads to no source on the roster |
| `voter-id` | Find out if you can vote in your state without ID | https://www.ncsl.org/elections-and-campaigns/voter-verification-without-id-documents | no source: link text names a state; the link leads to no source on the roster |
| `voter-id` | Contact your state and local election office | https://www.usa.gov/state-election-office | source `state-election-office`: USA.gov state directory page |
| `find-polling-place` | contact your state or local election office | https://www.usa.gov/state-election-office | source `state-election-office`: USA.gov state directory page |
| `find-polling-place` | Contact your state or local election office | https://www.usa.gov/state-election-office | source `state-election-office`: USA.gov state directory page |
| `voter-fraud` | Contact your state, local, or territorial election office | https://www.usa.gov/state-election-office | source `state-election-office`: USA.gov state directory page |
| `voter-fraud` | report it to your state, local, or territorial election office | https://www.usa.gov/state-election-office | source `state-election-office`: USA.gov state directory page |
| `voter-accessibility-laws` | contact your state or local election office | https://www.usa.gov/state-election-office | source `state-election-office`: USA.gov state directory page |
| `voter-accessibility-laws` | ask your state or local election office | https://www.usa.gov/state-election-office | source `state-election-office`: USA.gov state directory page |
| `state-local-elections` | check with your state or local election office | https://www.usa.gov/state-election-office | source `state-election-office`: USA.gov state directory page |
| `state-local-elections` | check with your state or local election office | https://www.usa.gov/state-election-office | source `state-election-office`: USA.gov state directory page |
| `midterm-elections` | Find your state | https://www.usvotefoundation.org/state-election-dates-and-deadlines | no source: link text names a state; the link leads to no source on the roster |
| `primaries-caucuses` | Your state or local election office | https://www.usa.gov/state-election-office | source `state-election-office`: USA.gov state directory page |
| `electoral-college` | Find out how many electoral votes each state gets. | https://www.loc.gov/resource/g3701f.cp000001/ | no source: link text names a state; the link leads to no source on the roster |
| `voter-registration-card` | contact your state or local election office | https://www.usa.gov/state-election-office | source `state-election-office`: USA.gov state directory page |
| `voter-registration-card` | contact your state or local election office | https://www.usa.gov/state-election-office | source `state-election-office`: USA.gov state directory page |
| `voter-registration-card` | Contact your state or local election office | https://www.usa.gov/state-election-office | source `state-election-office`: USA.gov state directory page |
| `register-to-vote` | Find your department of motor vehicles office. | https://www.usa.gov/state-motor-vehicle-services | source `state-motor-vehicle-services`: USA.gov state directory page |
| `register-to-vote` | Check with your state’s election office to find out what documentation they accept. | https://www.usa.gov/state-election-office | source `state-election-office`: USA.gov state directory page |
| `change-voter-registration` | Change the party listed on your registration through your state election office. | https://www.usa.gov/state-election-office | source `state-election-office`: USA.gov state directory page |
| `change-voter-registration` | Find your state or local election office | https://www.eac.gov/voters/voter-registration-cancellations | no source: link text names a state; the link leads to no source on the roster |
| `voter-registration-deadlines` | contact your state or territory's election office | https://www.usa.gov/state-election-office | source `state-election-office`: USA.gov state directory page |
| `unemployment-benefits` | Select your state on this map | https://www.careeronestop.org/LocalHelp/UnemploymentBenefits/unemployment-benefits.aspx | no source: link text names a state; the link leads to no source on the roster |
| `unemployment-benefits` | Select your state on this map | https://www.careeronestop.org/LocalHelp/UnemploymentBenefits/unemployment-benefits.aspx | no source: link text names a state; the link leads to no source on the roster |
| `family-leave-act` | Find out if your state has a program and check its eligibility rules. | https://www.dol.gov/agencies/whd/state/fmla | no source: link text names a state; the link leads to no source on the roster |
| `minimum-wage` | Check the minimum wage in your state. | https://www.dol.gov/agencies/whd/minimum-wage/state | no source: link text names a state; the link leads to no source on the roster |
| `minimum-wage` | Find out if your state has a higher minimum wage for tipped workers. | https://www.dol.gov/agencies/whd/state/minimum-wage/tipped | no source: link text names a state; the link leads to no source on the roster |
| `termination-for-employers` | See your state labor department website | https://www.dol.gov/agencies/whd/state/contacts | no source: link text names a state; the link leads to no source on the roster |
| `wrongful-termination` | report your termination to your state's labor department | https://www.dol.gov/agencies/whd/state/contacts | no source: link text names a state; the link leads to no source on the roster |
| `workers-compensation` | Contact your state workers' compensation office | https://www.dol.gov/agencies/owcp/wc | no source: link text names a state; the link leads to no source on the roster |
| `report-safety-violations` | Contact your state's department of labor to report unsafe work practices. | https://www.dol.gov/agencies/whd/state/contacts | no source: link text names a state; the link leads to no source on the roster |
| `workplace-laws` | Contact your state department of labor to learn about the labor laws in your state. | https://www.dol.gov/agencies/whd/state/contacts | no source: link text names a state; the link leads to no source on the roster |
| `job-help` | Search for jobs in your state's job bank | https://www.careeronestop.org/JobSearch/FindJobs/state-job-banks.aspx | no source: link text names a state; the link leads to no source on the roster |
| `job-help` | Visit your state government website | https://www.usa.gov/state-governments | source `state-governments`: USA.gov state directory page |
| `job-training` | Find your state labor department website | https://www.dol.gov/agencies/whd/state/contacts | no source: link text names a state; the link leads to no source on the roster |
| `disability-caregiver` | Contact your state’s Medicaid office for more information. | https://www.medicaid.gov/about-us/where-can-people-get-help-medicaid-chip | source `medicaid-state-contacts`: roster source |
| `disability-caregiver` | contact your state labor office | https://www.dol.gov/agencies/whd/state/contacts | no source: link text names a state; the link leads to no source on the roster |
| `disability-rights` | report it to your state social services agency | https://www.usa.gov/state-social-services | source `state-social-services`: USA.gov state directory page |
| `citizenship-no-birth-certificate` | Contact the vital records office in your birth state | https://www.cdc.gov/nchs/w2w/index.htm?CDC_AA_refVal=https%3A%2F%2Fwww.cdc.gov%2Fnchs%2Fw2w.htm | no source: link text names a state; the link leads to no source on the roster |
| `non-citizen-driving` | state department of motor vehicles | https://www.usa.gov/state-motor-vehicle-services | source `state-motor-vehicle-services`: USA.gov state directory page |
| `non-citizen-driving` | state department of motor vehicles | https://www.usa.gov/state-motor-vehicle-services | source `state-motor-vehicle-services`: USA.gov state directory page |
| `real-id` | Visit your state’s driver’s licensing agency website | https://www.usa.gov/state-motor-vehicle-services | source `state-motor-vehicle-services`: USA.gov state directory page |
| `real-id` | Visit your state's driver's licensing agency website | https://www.usa.gov/state-motor-vehicle-services | source `state-motor-vehicle-services`: USA.gov state directory page |
| `complaint-about-prison` | state department of corrections | https://www.usa.gov/state-corrections | source `state-corrections`: USA.gov state directory page |
| `complaint-about-prison` | complain to the state department of corrections | https://www.usa.gov/state-corrections | source `state-corrections`: USA.gov state directory page |
| `complaint-about-prison` | Contact your governor | https://www.usa.gov/state-governor | source `state-governor`: USA.gov state directory page |
| `prisoner-records` | contact the state's department of corrections | https://www.usa.gov/state-corrections | source `state-corrections`: USA.gov state directory page |
| `visit-prisoner-send-money` | Contact the state or local corrections department | https://www.usa.gov/state-corrections | source `state-corrections`: USA.gov state directory page |
| `impeachment` | Find your state legislature’s website | https://www.congress.gov/state-legislature-websites | no source: link text names a state; the link leads to no source on the roster |
| `government-copyright` | Contact your state | https://www.usa.gov/state-governments | source `state-governments`: USA.gov state directory page |
| `government-copyright` | local government | https://www.usa.gov/local-governments | source `local-governments`: USA.gov state directory page |
| `check-tax-withholding` | contact your state’s tax agency | https://taxadmin.org/fta-members/ | no source: link text names a state; the link leads to no source on the roster |
| `tax-return-transcripts` | your state's department of revenue | https://taxadmin.org/fta-members/ | no source: link text names a state; the link leads to no source on the roster |
| `state-taxes` | Find your state’s tax agency web page for information about state taxes | https://taxadmin.org/fta-members/ | no source: link text names a state; the link leads to no source on the roster |
| `state-taxes` | get your state’s current tax forms | https://taxadmin.org/state-tax-forms/ | no source: link text names a state; the link leads to no source on the roster |
| `state-taxes` | Find your local government’s website | https://www.usa.gov/local-governments | source `local-governments`: USA.gov state directory page |
| `federal-tax-forms` | Use this IRS page to find your state and the address to mail your tax forms. | https://www.irs.gov/filing/where-to-file-paper-tax-returns-with-or-without-a-payment | no source: link text names a state; the link leads to no source on the roster |
| `check-tax-status` | Contact your state’s taxation department | https://taxadmin.org/fta-members/ | no source: link text names a state; the link leads to no source on the roster |
| `unclaimed-tax-refunds` | your state revenue department | https://taxadmin.org/fta-members/ | no source: link text names a state; the link leads to no source on the roster |
| `government-agency-complaints` | find its contact information on its website | https://www.usa.gov/state-governments | source `state-governments`: USA.gov state directory page |
| `online-purchase-complaints` | state’s consumer protection office | https://www.usa.gov/state-consumer | source `state-consumer`: USA.gov state directory page |
| `company-product-service-complaints` | local consumer protection office | https://www.usa.gov/state-consumer | source `state-consumer`: USA.gov state directory page |
| `car-complaints` | state consumer protection agency | https://www.usa.gov/state-consumer | source `state-consumer`: USA.gov state directory page |
| `car-complaints` | state consumer protection agency | https://www.usa.gov/state-consumer | source `state-consumer`: USA.gov state directory page |
| `car-complaints` | state consumer protection agency | https://www.usa.gov/state-consumer | source `state-consumer`: USA.gov state directory page |
| `car-complaints` | state's attorney general | https://www.usa.gov/state-attorney-general | source `state-attorney-general`: USA.gov state directory page |
| `phone-company-complaints` | Contact your state consumer protection office | https://www.usa.gov/state-consumer | source `state-consumer`: USA.gov state directory page |
| `tv-complaints` | contact your local government | https://www.usa.gov/local-governments | source `local-governments`: USA.gov state directory page |
| `mortgage-company-complaints` | file a complaint with your state consumer protection office | https://www.usa.gov/state-consumer | source `state-consumer`: USA.gov state directory page |
| `bank-credit-complaints` | Find your state's securities regulator. | https://www.nasaa.org/contact-your-regulator/ | no source: link text names a state; the link leads to no source on the roster |
| `travel-complaints` | State consumer protection office | https://www.usa.gov/state-consumer | source `state-consumer`: USA.gov state directory page |
| `travel-complaints` | state consumer protection office | https://www.usa.gov/state-consumer | source `state-consumer`: USA.gov state directory page |
| `travel-complaints` | state consumer protection office | https://www.usa.gov/state-consumer | source `state-consumer`: USA.gov state directory page |
| `when-to-vote` | Find your state | https://www.usvotefoundation.org/state-election-dates-and-deadlines | no source: link text names a state; the link leads to no source on the roster |
| `child-care-head-start` | Find child care financial assistance programs in your state. | https://childcare.gov/state-resources | no source: link text names a state; the link leads to no source on the roster |
| `courts` | state or territory court website | https://www.ncsc.org/information-and-resources/state-court-websites | no source: link text names a state; the link leads to no source on the roster |
| `special-education` | contact your state’s early intervention service | https://www.cdc.gov/ncbddd/actearly/parents/states.html | no source: link text names a state; the link leads to no source on the roster |
| `citizen-science` | Visit your state government website | https://www.usa.gov/state-governments | source `state-governments`: USA.gov state directory page |

## Tasks that mention states and link to no state page

20 tasks have text that matches a state pattern in `contract/mapping.json` and no state-level link. They are not on the state-varying list, because the page routes nowhere by state. They have no state version. That is a gap, not a statement that the task is the same in every state.

`legal-aid`, `unclaimed-money`, `welfare-benefits`, `food-stamps`, `health-information`, `school-meals`, `census-data`, `public-housing`, `tenant-rights`, `avoid-foreclosure`, `emergency-housing`, `confirm-voter-registration`, `disability-benefits-while-working`, `disability-jobs-training`, `authenticate-us-document`, `crime-statistics`, `was-tax-return-received`, `tax-disaster-relief`, `mental-health`, `report-crime`

## Limits

- A `cdc-w2w` record holds the first event of the page's section for the task, for example the state-level office for marriage records. When a section lists a second event, such as county records, that event is not stored. Follow the record's `source_url` for it.
- A fee is stored only as the source's own short cost line. A source page that states no cost line gives a `null` fee. `null` means the dataset holds no value. It never means free.
- A USA.gov directory record holds one link and no office name, because the directory page prints a link and a state name only.
- `CRAWL_REPORT.md` describes the federal layer as it was built before the state layer was added. `manifest.json` describes both layers.
