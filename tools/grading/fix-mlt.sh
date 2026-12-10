#!/bin/sh
# Patches the Kdenlive connector's MLT export:
#  - it writes a 16:9 display aspect even for portrait projects
#  - MLT's avfilter.* filters need "av."-prefixed parameters; the connector
#    writes bare names, so white balance and saturation were silently ignored
#  - its filter_set_param can't change colortemperature, so set it here
# Usage: fix-mlt.sh FILE.mlt TEMPERATURE
sed -i -e 's/sample_aspect_num="10240" sample_aspect_den="3240" display_aspect_num="16" display_aspect_den="9"/sample_aspect_num="1" sample_aspect_den="1" display_aspect_num="9" display_aspect_den="16"/' \
       -e "s|<property name=\"\(av\.\)\{0,1\}temperature\">[0-9.]*</property>|<property name=\"av.temperature\">$2</property>|" \
       -e 's|<property name="saturation">|<property name="av.saturation">|' "$1"
