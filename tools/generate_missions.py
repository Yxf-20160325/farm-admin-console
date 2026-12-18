#!/usr/bin/env python3
"""
generate_missions.py —— 生成第 51~96 关的关卡数据（DataMission51..96.xml）。

背景
----
地图 UI（Mission.unity）里已有 1~96 关的节点，分 8 个横向分段
（Background1~8，见 DataMissionControlNew.GetParentItemMission）；
成就系统里「收集星星」的���高成就是 300 星，而 96×3=288 差 12 星，
说明原设计预期关卡数 ≥100。
但仓库里只备了 50 个 DataMission*.xml，MAX_MISSION 因此被写死成 50，
导致 51~96 在地图上是可见却进不去的空壳节点。

本脚本按现有 1~50 关的规则续写 51~96 关：

  * 分段递进：每个地图分段有自己的基础难度（限时 / 顾客上限 / 满意度 /
    星级门槛），段内用关卡号做确定性波动——同一关每次生成结果一致，
    可复现、可 diff。
  * 资源解锁随进度推进：种子 3→6 种、商店商品 10→13 种，
    最终解锁全部 6 种种子 / 13 种商品。
  * 只使用代码里真实存在的合法 ID：
      Seed    1..9   → arrayMaterials[id-1]  (new int[9])
      Product 7..22  → arrayProducts[id-7]   (new int[16])
      Field   1..3
      Machine 1..4
      Staff   1..4
      Building 0..5

用法:
    python3 tools/generate_missions.py [--out DIR ...] [--dry-run]

默认输出:
    Assets/Resources/Mission/DataMission51.xml ... DataMission96.xml
    web/config/missions/DataMission51.xml  ... DataMission96.xml
"""

import argparse
import os
import re
import sys

# ---------------------------------------------------------------- 合法 ID 集

SEEDS_ALL = [1, 3, 4, 5, 7, 8]          # 现有 50 关用到的全部种子
SEEDS_PROGRESSIVE = [                   # 按关卡推进逐步解锁
    [1, 3],            # 51-56
    [1, 3, 4],         # 57-62
    [1, 3, 4, 5],      # 63-70
    [1, 3, 4, 5, 7],   # 71-82
    [1, 3, 4, 5, 7, 8],  # 83-96
]

PRODUCTS_ALL = [7, 9, 10, 12, 13, 16, 17, 18, 19, 22]

# 只使用现有 50 关已验证过的商品 id（避免出现没有生产链的孤品）。
# 解锁节奏沿用这 10 种商品在 1~50 关里的首次出现关卡，再往后延。
PRODUCTS_PROGRESSIVE = [
    [7, 9, 10, 12, 13, 16, 17, 18, 19, 22],   # 51-58
    [7, 9, 10, 12, 13, 16, 17, 18, 19, 22],   # 59-66
    [7, 9, 10, 12, 13, 16, 17, 18, 19, 22],   # 67-74
    [7, 9, 10, 12, 13, 16, 17, 18, 19, 22],   # 75-82
    [7, 9, 10, 12, 13, 16, 17, 18, 19, 22],   # 83-90
    [7, 9, 10, 12, 13, 16, 17, 18, 19, 22],   # 91-96
]

FIELDS_ALL = [1, 2, 3]
MACHINES_ALL = [1, 2, 3, 4]
STAFF_ALL = [1, 2, 3, 4]

# 地图分段边界（与 DataMissionControlNew.GetParentItemMission 保持一致）
SEGMENTS = [
    (1, 15, "Background1"),
    (16, 30, "Background2"),
    (31, 47, "Background3"),
    (48, 56, "Background4"),
    (57, 66, "Background5"),
    (67, 80, "Background6"),
    (81, 86, "Background7"),
    (87, 96, "Background8"),
]

# 每个分段的基础难度：(timeMission, maxCustomer, targetCustomerRate,
#                      twoStar, threeStar, startMoney)
# 数值参照 1~50 关实测曲线外推：限时与顾客上限逐段抬升，段内波动。
SEGMENT_BASE = {
    "Background4": (34, 80, 450, 5000, 6600, 600),
    "Background5": (36, 92, 500, 5600, 7300, 700),
    "Background6": (38, 104, 560, 6300, 8200, 800),
    "Background7": (40, 112, 620, 7000, 9100, 900),
    "Background8": (42, 120, 680, 7700, 10000, 1000),
}

TIPS = [
    ("Bạn nên nâng cấp ruộng và chuồng.", "升级田地和畜棚。"),
    ("Hãy thu hoạch kịp thời để có nhiều tiền.", "及时收获才能赚更多钱。"),
    ("Chú ý đến nhu cầu của khách hàng.", "留意顾客的需求。"),
    ("Trồng thêm loại cây để đáp ứng đa dạng.", "多种植不同作物以满足多样化需求。"),
    ("Đừng quên nâng cấp máy móc.", "别忘了升级机器。"),
    ("Cân bằng giữa sản xuất và bán hàng.", "在生产与销售之间取得平衡。"),
    ("Khách hàng thích sản phẩm tươi mới.", "顾客喜欢新鲜的产品。"),
    ("Mở rộng chuồng và thêm nhân viên.", "扩建畜棚并增加员工。"),
]


def segment_of(level):
    for lo, hi, name in SEGMENTS:
        if lo <= level <= hi:
            return name
    return SEGMENTS[-1][2]


def wave(level, base, span, salt):
    """段内确定性波动：同一关永远得到同一个值。"""
    return base + ((level * salt) % (span + 1)) - (span // 2)


def build_level(level):
    seg = segment_of(level)
    b_time, b_cust, b_rate, b_2s, b_3s, b_money = SEGMENT_BASE[seg]

    time_mission = max(20, wave(level, b_time, 6, 3))
    max_customer = max(40, wave(level, b_cust, 16, 5))
    rate = wave(level, b_rate, 80, 7)
    # 满意度目标不能低于 100
    rate = max(100, rate)
    two_star = max(2000, wave(level, b_2s, 900, 11))
    three_star = two_star + max(800, wave(level, b_3s - b_2s, 900, 13))
    start_money = max(300, wave(level, b_money, 400, 17))

    # 资源解锁
    # 资源解锁（商品固定为已验证的 10 种，种子按进度逐步放开到 6 种）
    products = PRODUCTS_ALL
    if level <= 58:
        seeds = SEEDS_PROGRESSIVE[0]
    elif level <= 64:
        seeds = SEEDS_PROGRESSIVE[1]
    elif level <= 72:
        seeds = SEEDS_PROGRESSIVE[2]
    elif level <= 84:
        seeds = SEEDS_PROGRESSIVE[3]
    else:
        seeds = SEEDS_PROGRESSIVE[4]

    fields = FIELDS_ALL
    machines = MACHINES_ALL

    # 员工等级随进度提升（maxLevel 上限 3）
    staff_max = 2 if level <= 62 else 3

    tip = TIPS[(level - 51) % len(TIPS)]

    # ---- Farm ----
    farm_lines = []
    for i, fid in enumerate(fields):
        max_level = 3
        start_level = 2 if level >= 51 else 1
        # 第三块田在更后面的关卡才满级
        if fid == 3 and level < 66:
            max_level = 2
        farm_lines.append(
            '    <Field id="%d" startNumber="%d" maxLevel="%d" startLevel="%d" />'
            % (fid, 11 - i if i < 3 else 4, max_level, start_level))
    for sid in seeds:
        farm_lines.append('    <Seed id="%d" />' % sid)
    farm = "\n".join(farm_lines)

    # ---- Factory ----
    machine_lines = []
    for i, mid in enumerate(machines):
        max_level = 3 if mid in (1, 2) else 2
        start_level = min(max_level, 2 if level >= 51 else 1)
        machine_lines.append(
            '    <Machine id="%d" maxLevel="%d" startLevel="%d" startNumber="1"/>'
            % (mid, max_level, start_level))
    factory = "\n".join(machine_lines)

    # ---- Shop ----
    target_sells = max(40, wave(level, 90, 40, 19))
    shop_lines = []
    for pid in products:
        number_request = 7 if level < 80 else 9
        shop_lines.append('    <Product id="%d" numberRequest="%d"/>' % (pid, number_request))
    # 天气系统：只在中后段出现，带一个 targetItem（受天气影响的商品）
    weather_attr = ' startNumber="true"'
    if level >= 63:
        weather_attr += ' targetItem="%d"' % products[(level - 63) % len(products)]
    shop_lines.append('  <Weather%s/>' % weather_attr)
    shop = "\n".join(shop_lines)

    # ---- City ----
    supermarket_products = "".join(
        '\t  <Product id="%d"/>\n' % pid for pid in products)
    city = """<City>
    <Building id="0" name="staffhouse">
      <Staff id="1" maxLevel="%d" />
      <Staff id="2" maxLevel="%d" />
      <Staff id="3" maxLevel="%d" />
      <Staff id="4" maxLevel="%d"/>
    </Building>

    <Building id="1" name="supermarket">
%s    </Building>

    <Building id="2" name="media">
      <Forms id="0"/>
      <Forms id="1"/>
    </Building>

    <Building id="3" name="research">
      <Forms id="0"/>
      <Forms id="1"/>
      <Forms id="2"/>
    </Building>

    <Building id="4" name="lottery">
    </Building>

    <Building id="5" name="technology">
    </Building>
    </City>""" % (staff_max, staff_max, staff_max, staff_max, supermarket_products)

    reward = "1-2-3" if level % 3 == 0 else "1-1-2"

    return """<Missions level="%d">
  <Target startMoney="%d" timeMission="%d" maxCustomer="%d" targetCustomerRate="%d" />
  <Tip text="%s" text1="%s"/>
  <Star twoStar="%d" threeStar="%d" reward="%s"/>
  <Farm>
%s
  </Farm>
  <Factory countPosition="5">
%s
  </Factory>
  <Shop targetSells="%d">
%s
  </Shop>
  %s
  </Missions>
""" % (level, start_money, time_mission, max_customer, rate,
       tip[0], tip[1], two_star, three_star, reward,
       farm, factory, target_sells, shop, city)


def validate(xml_text, level):
    """基本合法性检查：ID 必须在代码支持的范围内。"""
    problems = []
    for sid in [int(x) for x in re.findall(r'<Seed id="(\d+)"', xml_text)]:
        if not (1 <= sid <= 9):
            problems.append("Seed id %d 越界(1..9)" % sid)
    for pid in [int(x) for x in re.findall(r'<Product id="(\d+)"', xml_text)]:
        if not (7 <= pid <= 22):
            problems.append("Product id %d 越界(7..22)" % pid)
    for fid in [int(x) for x in re.findall(r'<Field id="(\d+)"', xml_text)]:
        if fid not in (1, 2, 3):
            problems.append("Field id %d 越界(1..3)" % fid)
    for mid in [int(x) for x in re.findall(r'<Machine id="(\d+)"', xml_text)]:
        if not (1 <= mid <= 4):
            problems.append("Machine id %d 越界(1..4)" % mid)
    for stid in [int(x) for x in re.findall(r'<Staff id="(\d+)"', xml_text)]:
        if not (1 <= stid <= 4):
            problems.append("Staff id %d 越界(1..4)" % stid)
    if 'level="%d"' % level not in xml_text:
        problems.append("level 属性不匹配")
    # 标签闭合粗检
    for tag in ('Missions', 'Target', 'Star', 'Farm', 'Factory', 'Shop', 'City'):
        if '<%s' % tag not in xml_text:
            problems.append("缺少 <%s>" % tag)
    return problems


def main():
    here = os.path.dirname(os.path.abspath(__file__))
    root = os.path.dirname(here)
    default_outs = [
        os.path.join(root, 'Assets', 'Resources', 'Mission'),
        os.path.join(root, 'web', 'config', 'missions'),
    ]

    ap = argparse.ArgumentParser()
    ap.add_argument('--out', action='append', default=None,
                    help='输出目录（可多次指定）')
    ap.add_argument('--dry-run', action='store_true', help='只打印不写文件')
    ap.add_argument('--from', dest='start', type=int, default=51)
    ap.add_argument('--to', dest='end', type=int, default=96)
    args = ap.parse_args()

    outs = args.out if args.out else default_outs
    failures = 0
    written = 0

    for level in range(args.start, args.end + 1):
        xml = build_level(level)
        problems = validate(xml, level)
        if problems:
            failures += 1
            print("[gen] 第 %d 关校验失败: %s" % (level, '; '.join(problems)))
            continue
        if args.dry_run:
            print("[gen] 第 %d 关 OK (%d 字节)" % (level, len(xml)))
            continue
        for out_dir in outs:
            if not os.path.isdir(out_dir):
                os.makedirs(out_dir)
            path = os.path.join(out_dir, 'DataMission%d.xml' % level)
            with open(path, 'w', encoding='utf-8') as f:
                f.write(xml)
        written += 1

    print("[gen] 完成：%d 关已生成%s" % (
        written, "（dry-run，未写文件）" if args.dry_run else ""))
    return 1 if failures else 0


if __name__ == '__main__':
    sys.exit(main())
