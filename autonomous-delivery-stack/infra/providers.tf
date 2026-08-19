provider "aws" {
  region = var.aws_region

  default_tags {
    tags = {
      Stack       = "autonomous-delivery"
      Environment = var.environment
      ManagedBy   = "terraform"
    }
  }
}

provider "random" {}

provider "tls" {}
