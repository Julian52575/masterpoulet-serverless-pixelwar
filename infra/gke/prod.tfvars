# PROD was deleted on 2026-12-04; reconstruction needs a separate reviewed decision.
project_id              = "masterpoulet-prod"
region                  = "europe-west3"
zone                    = "europe-west3-b"
cluster_name            = "masterpoulet-prod-gke"
network_name            = "masterpoulet-prod-vpc"
subnet_name             = "masterpoulet-prod-vpc-subnet"
pods_range_name         = "masterpoulet-prod-vpc-subnet-pods"
services_range_name     = "masterpoulet-prod-vpc-subnet-services"
node_service_account_id = "masterpoulet-prod-gke-nodes"
node_pool_name          = "github-runners"
machine_type            = "e2-standard-2"
disk_size_gb            = 30
disk_type               = "pd-standard"
# Match DEV's protected capacity until the Small is actually qualified.
node_autoscaling           = { min = 1, max = 3 }
system_node_pool_name      = "system"
system_machine_type        = "e2-small"
e2_small_capacity_verified = false
system_node_count          = 1
system_disk_size_gb        = 30
deletion_protection        = true
