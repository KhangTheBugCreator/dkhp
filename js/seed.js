/* seed.js — Realistic sample dataset with shared theory, split practice groups,
 * conflicts and a false-positive case. Returns fresh, mutable copies on every call.
 * Owner: data-persistence.
 */
(function () {
  'use strict';

  var root = typeof window !== 'undefined' ? window : globalThis;
  var ScheduleApp = root.ScheduleApp = root.ScheduleApp || {};

  function makeTimeline(id, stage, startDate, endDate, weekday, session, periodStart, periodEnd) {
    return {
      id: id,
      stage: stage,
      startDate: startDate,
      endDate: endDate,
      weekday: weekday,
      session: session,
      periodStart: periodStart,
      periodEnd: periodEnd
    };
  }

  function makeGroup(id, name, gv, timelines) {
    var group = { id: id, name: name, timelines: timelines };
    if (gv) group.gv = gv;
    return group;
  }

  function createSeedData() {
    // Every call constructs brand-new objects, arrays and registrations.
    var subjects = [
      { id: 'sub-tp', code: 'MATH101', name: 'Tích phân A1' },
      { id: 'sub-ds', code: 'MATH102', name: 'Đại số tuyến tính' },
      { id: 'sub-xs', code: 'MATH103', name: 'Xác suất thống kê' },
      { id: 'sub-vl', code: 'PHYS101', name: 'Vật lý đại cương' }
    ];

    var classes = [
      {
        id: 'cls-tp-01', subjectId: 'sub-tp', lecturer: 'Nguyễn Văn A', group: '01',
        className: 'DA24TTA-TP1',
        theoryTimelines: [
          makeTimeline('cls-tp-01-lt1', 'theory', '2026-12-22', '2027-02-22', 2, 'morning', 1, 4),
          makeTimeline('cls-tp-01-lt2', 'theory', '2027-02-23', '2027-04-02', 3, 'afternoon', 6, 9)
        ],
        practiceGroups: [
          makeGroup('cls-tp-01-g1', 'Tổ 1', 'Nguyễn Văn A', [
            makeTimeline('cls-tp-01-g1-tl1', 'practice', '2026-12-24', '2027-04-01', 4, 'morning', 1, 3)
          ]),
          makeGroup('cls-tp-01-g2', 'Tổ 2', 'Lê Thị Bình', [
            makeTimeline('cls-tp-01-g2-tl1', 'practice', '2026-12-24', '2027-04-01', 4, 'afternoon', 6, 8)
          ])
        ]
      },
      {
        id: 'cls-tp-02', subjectId: 'sub-tp', lecturer: 'Trần Thị B', group: '02',
        className: 'DA24TTA-TP2',
        theoryTimelines: [
          makeTimeline('cls-tp-02-lt1', 'theory', '2026-12-22', '2027-02-22', 1, 'morning', 1, 4),
          makeTimeline('cls-tp-02-lt2', 'theory', '2027-02-23', '2027-04-02', 2, 'afternoon', 6, 9)
        ],
        practiceGroups: [
          makeGroup('cls-tp-02-g1', 'Tổ 1', '', [
            makeTimeline('cls-tp-02-g1-tl1', 'practice', '2026-12-25', '2027-04-02', 5, 'morning', 1, 3)
          ])
        ]
      },
      {
        id: 'cls-ds-01', subjectId: 'sub-ds', lecturer: 'Lê Minh C', group: '01',
        className: 'DA24TTA-DS1',
        theoryTimelines: [
          makeTimeline('cls-ds-01-lt1', 'theory', '2026-12-22', '2027-02-22', 2, 'morning', 1, 4)
        ],
        practiceGroups: [
          makeGroup('cls-ds-01-g1', 'Tổ 1', 'Lê Minh C', [
            makeTimeline('cls-ds-01-g1-tl1', 'practice', '2026-12-23', '2027-04-01', 3, 'afternoon', 6, 8)
          ]),
          makeGroup('cls-ds-01-g2', 'Tổ 2', 'Phạm Thu D', [
            makeTimeline('cls-ds-01-g2-tl1', 'practice', '2026-12-23', '2027-04-01', 3, 'morning', 1, 3)
          ])
        ]
      },
      {
        id: 'cls-ds-02', subjectId: 'sub-ds', lecturer: 'Phạm Thu D', group: '02',
        className: 'DA24TTA-DS2',
        theoryTimelines: [
          makeTimeline('cls-ds-02-lt1', 'theory', '2026-12-22', '2027-02-22', 1, 'morning', 1, 4)
        ],
        practiceGroups: [
          makeGroup('cls-ds-02-g1', 'Tổ 1', 'Phạm Thu D', [
            makeTimeline('cls-ds-02-g1-tl1', 'practice', '2026-12-24', '2027-04-01', 4, 'afternoon', 6, 8)
          ])
        ]
      },
      {
        id: 'cls-ds-03', subjectId: 'sub-ds', lecturer: 'Võ Hoàng E', group: '03',
        className: 'DA24TTA-DS3',
        theoryTimelines: [
          makeTimeline('cls-ds-03-lt1', 'theory', '2026-12-22', '2027-02-22', 3, 'morning', 1, 4)
        ],
        practiceGroups: [
          makeGroup('cls-ds-03-g1', 'Tổ 1', 'Võ Hoàng E', [
            makeTimeline('cls-ds-03-g1-tl1', 'practice', '2026-12-25', '2027-04-02', 5, 'afternoon', 6, 8)
          ])
        ]
      },
      {
        id: 'cls-xs-01', subjectId: 'sub-xs', lecturer: 'Đỗ Quốc F', group: '01',
        className: 'DA24TTA-XS1',
        theoryTimelines: [
          makeTimeline('cls-xs-01-lt1', 'theory', '2026-12-22', '2027-02-22', 2, 'afternoon', 6, 9)
        ],
        practiceGroups: [
          makeGroup('cls-xs-01-g1', 'Tổ 1', 'Đỗ Quốc F', [
            makeTimeline('cls-xs-01-g1-tl1', 'practice', '2027-01-06', '2027-04-01', 6, 'morning', 1, 4)
          ]),
          makeGroup('cls-xs-01-g2', 'Tổ 2', 'Ngô Thanh G', [
            makeTimeline('cls-xs-01-g2-tl1', 'practice', '2027-01-06', '2027-04-01', 6, 'afternoon', 6, 8)
          ])
        ]
      },
      {
        id: 'cls-xs-02', subjectId: 'sub-xs', lecturer: 'Ngô Thanh G', group: '02',
        className: 'DA24TTA-XS2',
        theoryTimelines: [
          makeTimeline('cls-xs-02-lt1', 'theory', '2026-12-22', '2027-02-22', 3, 'morning', 1, 4)
        ],
        practiceGroups: []
      },
      {
        id: 'cls-vl-01', subjectId: 'sub-vl', lecturer: 'Bùi Quốc Huy', group: '01',
        className: 'DA24TTA-VL1',
        theoryTimelines: [
          makeTimeline('cls-vl-01-lt1', 'theory', '2026-12-14', '2027-01-08', 6, 'morning', 1, 4),
          makeTimeline('cls-vl-01-lt2', 'theory', '2027-01-11', '2027-04-02', 1, 'afternoon', 6, 9)
        ],
        practiceGroups: [
          makeGroup('cls-vl-01-g1', 'Tổ 1', 'Bùi Quốc Huy', [
            makeTimeline('cls-vl-01-g1-tl1', 'practice', '2026-12-24', '2027-04-01', 4, 'afternoon', 6, 8)
          ]),
          makeGroup('cls-vl-01-g2', 'Tổ 2', 'Nguyễn Thị Lan', [
            makeTimeline('cls-vl-01-g2-tl1', 'practice', '2026-12-24', '2027-04-01', 4, 'morning', 1, 3)
          ])
        ]
      },
      {
        id: 'cls-vl-02', subjectId: 'sub-vl', lecturer: 'Nguyễn Thị Lan', group: '02',
        className: 'DA24TTA-VL2',
        theoryTimelines: [
          makeTimeline('cls-vl-02-lt1', 'theory', '2026-12-22', '2027-02-22', 1, 'afternoon', 6, 9),
          makeTimeline('cls-vl-02-lt2', 'theory', '2027-02-23', '2027-04-02', 3, 'morning', 1, 4)
        ],
        practiceGroups: [
          makeGroup('cls-vl-02-g1', 'Tổ 1', 'Nguyễn Thị Lan', [
            makeTimeline('cls-vl-02-g1-tl1', 'practice', '2026-12-26', '2027-04-02', 6, 'afternoon', 6, 8)
          ])
        ]
      }
    ];

    var registrations = {
      'sub-tp': { classId: 'cls-tp-01', practiceGroupId: 'cls-tp-01-g1' },
      'sub-ds': { classId: 'cls-ds-02', practiceGroupId: 'cls-ds-02-g1' }
    };

    return { subjects: subjects, classes: classes, registrations: registrations };
  }

  var seed = {
    createSeedData: createSeedData,
    SEED_VERSION: 2
  };

  ScheduleApp.seed = seed;
  if (typeof module !== 'undefined' && module.exports) module.exports = seed;
}());
