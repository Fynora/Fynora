/** What `jest.mock('../../api/endpoints')` returns in these tests. Everything answers, with nothing to say. */
export const mockPaymentApi = () => {
  const never = () => jest.fn().mockRejectedValue(new Error('not in this test'));
  return {
    transactionsApi: {
      search: never(), summary: never(), explanation: never(), source: never(), similar: never(), remove: never(), update: never(), updateCategory: never(),
      undoCategory: never(), markTransfer: never(), unmarkTransfer: never(), linkRefund: never(), unlinkRefund: never(), acknowledgeBankCorrection: never(), correctionHistory: never(),
    },
    inflowApi: { countsAs: never(), kinds: never(), setChoice: never(), clearChoice: never(), createKind: never() },
    categoriesApi: { list: never(), options: never(), create: never(), update: never(), usage: never(), delete: never() },
    accountsApi: { list: never() },
    entitlementsApi: { mine: never() },
    eventsApi: { ofBill: never(), list: never() },
    payeeJoinsApi: { view: never() },
    peopleApi: {
      billShares: never(), paymentPeople: never(), billSplit: never(), personOf: never(), person: never(), setRelationship: never(), suggestions: never(), link: never(), addEntry: never(),
    },
  };
};
